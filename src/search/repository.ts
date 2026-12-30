import type { PoolClient } from 'pg'
import { z } from 'zod'

import { createDatabaseClient } from '../database/client'
import { contentTypeSchema, type Locale, localeSchema } from '../domain/persistence'
import { locales } from '../i18n/locales'
import { translatedFieldsSchema } from '../translation/document-fields'
import { searchProjectionLockKey, searchRequestSchema, searchResultSchema } from './contracts'
import {
  materializeSearchProjection,
  type SearchProjection,
  type SearchSourceDocument,
} from './materialization'

import { technicalTerm, termIndex } from './terms'

export { technicalTerm } from './terms'

const sourceRowSchema = z.object({
  content_type: contentTypeSchema,
  document_id: z.uuid(),
  is_deleted: z.boolean(),
  raw_frontmatter: z.record(z.string(), z.json()),
  raw_markdown: z.string(),
  route_path: z.string().startsWith('/'),
  source_hash: z.string().regex(/^[a-f0-9]{64}$/),
  source_path: z.string().min(1),
  source_updated_at: z.date().nullable(),
  title: z.string().min(1),
  translated_markdown: z.string().nullable(),
  translated_fields: translatedFieldsSchema.nullable(),
  field_source_hash: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .nullable(),
  translation_locale: z.enum(['zh-hk', 'zh-tw', 'en-us']).nullable(),
  translation_source_hash: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .nullable(),
})

const searchRowSchema = z.object({
  snippet_source: z.string(),
  content_type: contentTypeSchema,
  matched_context: z.enum(['title', 'heading', 'body', 'metadata']),
  route_path: z.string().startsWith('/'),
  score: z.number().finite().nonnegative(),
  title: z.string().min(1),
})

function localeRoute(locale: Locale, routePath: string) {
  return `/${locale}${routePath}`
}

function compactText(value: string) {
  return value.replaceAll(/\s+/gu, ' ').trim()
}

export function createSearchSnippet(valueInput: unknown, queryInput: unknown, width = 180) {
  const value = compactText(z.string().parse(valueInput))
  const query = compactText(z.string().min(1).parse(queryInput))
  const safeWidth = z.number().int().min(80).max(400).parse(width)
  if (value.length <= safeWidth) return value
  const index = termIndex(value, query)
  const start = index < 0 ? 0 : Math.max(0, index - Math.floor((safeWidth - query.length) / 2))
  const end = Math.min(value.length, start + safeWidth)
  return `${start > 0 ? '…' : ''}${value.slice(start, end).trim()}${end < value.length ? '…' : ''}`
}

function groupSourceDocuments(rowsInput: readonly unknown[]): readonly SearchSourceDocument[] {
  const documents = new Map<string, SearchSourceDocument>()
  for (const rowInput of rowsInput) {
    const row = sourceRowSchema.parse(rowInput)
    if (row.is_deleted || row.raw_frontmatter.visibility === 'private') continue
    const existing = documents.get(row.document_id)
    const translations = existing ? { ...existing.translations } : {}
    if (row.translation_locale !== null && row.translated_markdown !== null) {
      translations[row.translation_locale] = {
        markdown: row.translated_markdown,
        sourceHash: row.translation_source_hash,
        fields: row.translated_fields ?? {},
        fieldSourceHash: row.field_source_hash,
      }
    }
    documents.set(row.document_id, {
      contentType: row.content_type,
      id: row.document_id,
      rawFrontmatter: row.raw_frontmatter,
      rawMarkdown: row.raw_markdown,
      routePath: row.route_path,
      sourceHash: row.source_hash,
      sourcePath: row.source_path,
      sourceUpdatedAt: row.source_updated_at,
      title: row.title,
      translations,
    })
  }
  return [...documents.values()]
}

async function readSourceDocuments(client: PoolClient, documentIds?: readonly string[]) {
  const parameters: unknown[] = []
  const documentFilter =
    documentIds === undefined
      ? ''
      : (() => {
          parameters.push(documentIds)
          return `WHERE document.id = ANY($${parameters.length}::uuid[])`
        })()
  const result = await client.query(
    `SELECT document.id AS document_id,
            document.content_type,
            document.source_path,
            document.title,
            document.raw_frontmatter,
            document.raw_markdown,
            document.source_hash,
            document.route_path,
            document.source_updated_at,
            document.is_deleted,
            translation.locale AS translation_locale,
            translation.translated_markdown,
            to_jsonb(translation)->'translated_fields' AS translated_fields,
            to_jsonb(translation)->>'field_source_hash' AS field_source_hash,
            translation.source_hash AS translation_source_hash
       FROM app.documents AS document
       LEFT JOIN app.document_translations AS translation
         ON translation.document_id = document.id
        AND translation.locale IN ('zh-hk', 'zh-tw', 'en-us')
       ${documentFilter}
      ORDER BY document.id, translation.locale`,
    parameters,
  )
  return groupSourceDocuments(result.rows)
}

async function writeProjection(client: PoolClient, projection: SearchProjection) {
  await client.query(
    `INSERT INTO app.search_documents
      (document_id, locale, content_type, route_path, title, headings, body, metadata,
       source_hash, projection_hash, source_updated_at, updated_at)
     VALUES
      ($1, $2::app.locale, $3::app.content_type, $4, $5, $6, $7, $8, $9, $10, $11,
       clock_timestamp())
     ON CONFLICT (document_id, locale) DO UPDATE
       SET content_type = EXCLUDED.content_type,
           route_path = EXCLUDED.route_path,
           title = EXCLUDED.title,
           headings = EXCLUDED.headings,
           body = EXCLUDED.body,
           metadata = EXCLUDED.metadata,
           source_hash = EXCLUDED.source_hash,
           projection_hash = EXCLUDED.projection_hash,
           source_updated_at = EXCLUDED.source_updated_at,
           updated_at = clock_timestamp()
     WHERE app.search_documents.projection_hash IS DISTINCT FROM EXCLUDED.projection_hash`,
    [
      projection.documentId,
      projection.locale,
      projection.contentType,
      projection.routePath,
      projection.title,
      projection.headings,
      projection.body,
      projection.metadata,
      projection.sourceHash,
      projection.projectionHash,
      projection.sourceUpdatedAt,
    ],
  )
}

export class SearchIndexRepository {
  readonly #client: ReturnType<typeof createDatabaseClient>

  constructor(connectionString: string) {
    this.#client = createDatabaseClient({
      applicationName: 'postgresql-pgroonga-search',
      connectionString,
      maxConnections: 6,
      queryTimeoutMilliseconds: 30_000,
    })
  }

  async close() {
    await this.#client.close()
  }

  async #workerTransaction<T>(work: (client: PoolClient) => Promise<T>) {
    const client = await this.#client.pool.connect()
    try {
      await client.query('BEGIN')
      await client.query('SET LOCAL ROLE site_content_worker')
      const result = await work(client)
      // Every completed projection refresh is a publication boundary for both slots.
      // The signed path/tag hook still handles route invalidation on the active slot.
      // Bootstrap and retained-release drills also rebuild the index before migration 0017.
      const schema = await client.query<{ available: boolean }>(
        "SELECT to_regclass('app.content_visibility_revision') IS NOT NULL AS available",
      )
      if (z.boolean().parse(schema.rows[0]?.available)) {
        const update = await client.query(
          'UPDATE app.content_visibility_revision SET revision = revision + 1 WHERE singleton',
        )
        if (update.rowCount !== 1) throw new Error('Missing shared content revision')
      }
      await client.query('COMMIT')
      return result
    } catch (error: unknown) {
      await client.query('ROLLBACK')
      throw error
    } finally {
      client.release()
    }
  }

  async refreshDocuments(
    documentIdsInput: readonly string[],
    localeInputs: readonly Locale[] = locales,
  ) {
    const documentIds = [...new Set(documentIdsInput.map((id) => z.uuid().parse(id)))].toSorted()
    const requestedLocales = [
      ...new Set(localeInputs.map((locale) => localeSchema.parse(locale))),
    ].toSorted()
    if (documentIds.length === 0 || requestedLocales.length === 0) return 0
    return this.#workerTransaction(async (client) => {
      for (const locale of requestedLocales) {
        await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [
          searchProjectionLockKey(locale),
        ])
      }
      const documents = await readSourceDocuments(client, documentIds)
      await client.query(
        `DELETE FROM app.search_documents AS search
          USING app.documents AS document
          WHERE search.document_id = document.id
            AND (document.is_deleted OR document.raw_frontmatter->>'visibility' = 'private')
            AND search.document_id = ANY($1::uuid[])
            AND search.locale = ANY($2::app.locale[])`,
        [documentIds, requestedLocales],
      )
      let count = 0
      for (const document of documents) {
        for (const locale of requestedLocales) {
          await writeProjection(client, materializeSearchProjection(document, locale))
          count += 1
        }
      }
      return count
    })
  }

  async reindexLocales(localeInputs: readonly Locale[]) {
    const requestedLocales = [
      ...new Set(localeInputs.map((locale) => localeSchema.parse(locale))),
    ].toSorted()
    if (!requestedLocales.length) return 0
    return this.#workerTransaction(async (client) => {
      for (const locale of requestedLocales) {
        await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [
          searchProjectionLockKey(locale),
        ])
      }
      const documents = await readSourceDocuments(client)
      await client.query(`DELETE FROM app.search_documents WHERE locale = ANY($1::app.locale[])`, [
        requestedLocales,
      ])
      let count = 0
      for (const document of documents) {
        for (const locale of requestedLocales) {
          await writeProjection(client, materializeSearchProjection(document, locale))
          count += 1
        }
      }
      return count
    })
  }

  async search(input: unknown) {
    const request = searchRequestSchema.parse(input)
    const startedAt = performance.now()
    const client = await this.#client.pool.connect()
    const acquiredAt = performance.now()
    let rowInputs: unknown[] = []
    try {
      await client.query('BEGIN READ ONLY')
      await client.query('SET LOCAL ROLE site_app')
      await client.query('SET LOCAL search_path TO app, public')
      await client.query("SET LOCAL statement_timeout = '8s'")
      const result = await client.query(
        `WITH ranked AS (SELECT title,
                route_path,
                content_type,
                headings, body, metadata,source_updated_at,
                lower(title)=lower($1::text) AS exact_title,
                CASE WHEN $6::text IS NULL THEN 0
                     WHEN title ~* $6 THEN 3
                     WHEN headings ~* $6 OR metadata ~* $6 THEN 2
                     WHEN body ~* $6 THEN 1 ELSE 0 END AS term_rank,
                (CASE WHEN lower(title) = lower($1::text) THEN 1000.0 ELSE 0.0 END +
                 pgroonga_score(tableoid, ctid))::double precision AS score
           FROM app.search_documents
          WHERE locale = $2::app.locale
            AND ($3::app.content_type IS NULL OR content_type = $3::app.content_type)
            AND ARRAY[title, headings, body, metadata] &@
                ($1::text, ARRAY[16, 8, 2, 4], 'search_documents_full_text_idx')::pgroonga_full_text_search_condition
          ORDER BY exact_title DESC,term_rank DESC,
                   score DESC,
                   source_updated_at DESC NULLS LAST,
                   route_path ASC
          LIMIT $4 OFFSET $5),
          contextual AS MATERIALIZED (
            SELECT ranked.*,
              CASE WHEN exact_title OR term_rank = 3 THEN 'title'
                   WHEN term_rank = 2 THEN CASE WHEN headings ~* $6 THEN 'heading' ELSE 'metadata' END
                   WHEN term_rank = 1 THEN 'body'
                   WHEN title &@ $1::text THEN 'title'
                   WHEN headings &@ $1::text THEN 'heading'
                   WHEN body &@ $1::text THEN 'body'
                   ELSE 'metadata' END AS matched_context
            FROM ranked)
          SELECT title,route_path,content_type,matched_context,score,
                 CASE matched_context WHEN 'title' THEN title WHEN 'heading' THEN headings
                    WHEN 'body' THEN CASE WHEN octet_length(body) <= 640 THEN body
                      ELSE substr(body,greatest(1,
                        (CASE WHEN term_rank = 1 THEN regexp_instr(body,$6,1,1,0,'i')
                         ELSE strpos(lower(body),lower($1::text)) END) - 220),640) END
                    ELSE metadata END AS snippet_source
          FROM contextual
          ORDER BY exact_title DESC,term_rank DESC,score DESC,source_updated_at DESC NULLS LAST,route_path ASC`,
        [
          request.query,
          request.locale,
          request.contentType ?? null,
          request.limit,
          request.offset ?? 0,
          technicalTerm(request.query),
        ],
      )
      rowInputs = result.rows
      await client.query('COMMIT')
    } catch (error: unknown) {
      await client.query('ROLLBACK')
      throw error
    } finally {
      client.release()
    }
    const results = rowInputs.map((rowInput) => {
      const row = searchRowSchema.parse(rowInput)
      return Object.freeze(
        searchResultSchema.parse({
          contentType: row.content_type,
          locale: request.locale,
          matchedContext: row.matched_context,
          route: localeRoute(request.locale, row.route_path),
          score: row.score,
          snippet: createSearchSnippet(row.snippet_source, request.query),
          title: row.title,
        }),
      )
    })
    console.log(
      JSON.stringify({
        durationMilliseconds: Math.round(performance.now() - startedAt),
        event: 'search_query_executed',
        poolWaitMs: Math.round(acquiredAt - startedAt),
        resultBytes: Buffer.byteLength(JSON.stringify(rowInputs)),
        contentType: request.contentType ?? 'all',
        locale: request.locale,
        resultCount: results.length,
      }),
    )
    return Object.freeze(results)
  }
}
