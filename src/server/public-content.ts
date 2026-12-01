import 'server-only'

import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm'
import { z } from 'zod'

import { techFootprintPayloadSchema, weightLossPayloadSchema } from '../control-plane/contracts'
import { ownerDigest } from '../control-plane/owner-password'
import { createDatabaseClient } from '../database/client'
import {
  contentAliases,
  documents,
  documentTranslations,
  ownerManagedDatasets,
} from '../database/schema'
import { type ContentType, contentTypeSchema } from '../domain/persistence'
import type { AppLocale } from '../i18n/locales'
import {
  documentFieldSourceHash,
  translatedFieldsSchema,
  wikiGroupSourceTitle,
} from '../translation/document-fields'
import { documentSummary } from '../web/content-compatibility'

const publicDocumentSchema = z.object({
  contentLocaleState: z.enum(['converted', 'fallback', 'mixed', 'source', 'translated']),
  contentType: contentTypeSchema,
  fallbackSegmentCount: z.number().int().nonnegative(),
  id: z.uuid(),
  localizedMarkdown: z.string().min(1).nullable(),
  pendingSegmentCount: z.number().int().nonnegative(),
  rawFrontmatter: z.record(z.string(), z.json()),
  rawMarkdown: z.string(),
  routePath: z.string().startsWith('/'),
  sourceHash: z.string().regex(/^[a-f0-9]{64}$/),
  sourcePath: z.string(),
  sourceUpdatedAt: z.coerce.date().nullable(),
  title: z.string().min(1),
  canonicalTitle: z.string().min(1).optional(),
  wikiGroupTitle: z.string().min(1).optional(),
  translatedSegmentCount: z.number().int().nonnegative(),
  translationMemoryHits: z.number().int().nonnegative(),
})

const publicDocumentSummarySchema = publicDocumentSchema
  .omit({ rawMarkdown: true, localizedMarkdown: true })
  .extend({ summary: z.string().optional() })

export type PublicDocumentSummary = Readonly<z.infer<typeof publicDocumentSummarySchema>>

export function summarizePublicDocument(document: PublicDocument) {
  const summary = document.contentType === 'wiki' ? undefined : documentSummary(document)
  return Object.freeze(
    publicDocumentSummarySchema.parse({
      ...document,
      ...(summary ? { summary } : {}),
    }),
  )
}

export function parsePublicDocumentSummaries(rows: readonly unknown[]) {
  return Object.freeze(rows.map((row) => Object.freeze(publicDocumentSummarySchema.parse(row))))
}

const publicDocumentRowSchema = publicDocumentSchema
  .omit({
    contentLocaleState: true,
    fallbackSegmentCount: true,
    pendingSegmentCount: true,
    translatedSegmentCount: true,
    translationMemoryHits: true,
  })
  .extend({
    translatedFields: translatedFieldsSchema.nullable().default(null),
    fieldSourceHash: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .nullable()
      .default(null),
    fallbackSegmentCount: z.number().int().nonnegative().nullable(),
    localizedLocale: z.enum(['zh-cn', 'zh-hk', 'zh-tw', 'en-us']).nullable(),
    localizedSourceHash: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .nullable(),
    pendingSegmentCount: z.number().int().nonnegative().nullable(),
    translatedSegmentCount: z.number().int().nonnegative().nullable(),
    translationMemoryHits: z.number().int().nonnegative().nullable(),
  })

export type PublicDocument = Readonly<z.infer<typeof publicDocumentSchema>>

export type RestrictedDocument =
  | Readonly<{ state: 'locked' }>
  | Readonly<{ state: 'authorized'; document: PublicDocument }>

const restrictedRowSchema = z.object({
  document: z.record(z.string(), z.unknown()).nullable(),
  translation: z.record(z.string(), z.unknown()).nullable(),
})

export function parsePublicDocument(row: unknown) {
  return Object.freeze(publicDocumentSchema.parse(row))
}

export function parsePublicDocuments(rows: readonly unknown[]) {
  return Object.freeze(rows.map(parsePublicDocument))
}

function requestedTranslationLocale(locale: AppLocale) {
  return locale === 'zh-cn' ? 'zh-cn' : locale
}

export function materializePublicDocument(rowInput: unknown, locale: AppLocale): PublicDocument {
  const row = publicDocumentRowSchema.parse(rowInput)
  const isCurrentEnglish =
    locale === 'en-us' &&
    row.localizedLocale === 'en-us' &&
    row.localizedSourceHash === row.sourceHash
  const hasRegionalMaterialization =
    (locale === 'zh-hk' || locale === 'zh-tw') && row.localizedLocale === locale
  const localizedMarkdown =
    isCurrentEnglish || hasRegionalMaterialization ? row.localizedMarkdown : null
  const fields =
    isCurrentEnglish && row.fieldSourceHash === documentFieldSourceHash(row.title, row.sourcePath)
      ? row.translatedFields
      : null
  const groupTitle = wikiGroupSourceTitle(row.sourcePath)
  const missingFields =
    Number(!fields?.title) + Number(groupTitle !== undefined && !fields?.wikiGroupTitle)
  const translatedFields =
    Number(fields?.title !== undefined) + Number(fields?.wikiGroupTitle !== undefined)
  // Persisted metrics retain their body-only contract; public counts include
  // metadata so a pending title never displays a misleading zero-block banner.
  const fallbackSegmentCount = isCurrentEnglish
    ? (row.fallbackSegmentCount ?? 0) + missingFields
    : 0
  const pendingSegmentCount = isCurrentEnglish ? (row.pendingSegmentCount ?? 0) + missingFields : 0
  const translatedSegmentCount = isCurrentEnglish
    ? (row.translatedSegmentCount ?? 0) + translatedFields
    : 0
  const translationMemoryHits = isCurrentEnglish
    ? (row.translationMemoryHits ?? 0) + translatedFields
    : 0
  const contentLocaleState =
    locale === 'zh-cn'
      ? 'source'
      : locale === 'zh-hk' || locale === 'zh-tw'
        ? 'converted'
        : !isCurrentEnglish || fallbackSegmentCount > 0
          ? translatedSegmentCount > 0 || fields?.title !== undefined
            ? 'mixed'
            : 'fallback'
          : 'translated'
  return Object.freeze(
    publicDocumentSchema.parse({
      ...row,
      canonicalTitle: row.title,
      title: fields?.title ?? row.title,
      ...(locale === 'en-us' && groupTitle
        ? { wikiGroupTitle: fields?.wikiGroupTitle ?? groupTitle }
        : {}),
      contentLocaleState,
      fallbackSegmentCount,
      localizedMarkdown,
      pendingSegmentCount,
      translatedSegmentCount,
      translationMemoryHits,
    }),
  )
}

export class PublicContentRepository {
  readonly #client: ReturnType<typeof createDatabaseClient>

  constructor(connectionString: string) {
    this.#client = createDatabaseClient({
      applicationName: 'nextjs-public-content',
      connectionString,
      maxConnections: 10,
      queryTimeoutMilliseconds: 5_000,
    })
  }

  async close() {
    await this.#client.close()
  }

  async list(contentType: ContentType, locale: AppLocale) {
    return this.#client.database.transaction(async (transaction) => {
      await transaction.execute(sql`SET LOCAL ROLE site_app`)
      const rows = await transaction
        .select({
          contentType: documents.contentType,
          id: documents.id,
          localizedMarkdown:
            contentType === 'wiki' ? sql<null>`NULL` : documentTranslations.translatedMarkdown,
          localizedLocale: documentTranslations.locale,
          localizedSourceHash: documentTranslations.sourceHash,
          fallbackSegmentCount: documentTranslations.fallbackSegmentCount,
          pendingSegmentCount: documentTranslations.pendingSegmentCount,
          translatedSegmentCount: documentTranslations.translatedSegmentCount,
          translationMemoryHits: documentTranslations.translationMemoryHits,
          rawFrontmatter: documents.rawFrontmatter,
          rawMarkdown: contentType === 'wiki' ? sql<string>`''` : documents.rawMarkdown,
          routePath: documents.routePath,
          sourceHash: documents.sourceHash,
          sourcePath: documents.sourcePath,
          sourceUpdatedAt: documents.sourceUpdatedAt,
          title: documents.title,
          // Whole-row JSON safely reads absent additive fields on the retained
          // pre-expand slot used during initial migration/rollback smoke tests.
          translatedFields: sql<unknown>`to_jsonb(document_translations)->'translated_fields'`,
          fieldSourceHash: sql<
            string | null
          >`to_jsonb(document_translations)->>'field_source_hash'`,
        })
        .from(documents)
        .leftJoin(
          documentTranslations,
          and(
            eq(documentTranslations.documentId, documents.id),
            eq(documentTranslations.locale, requestedTranslationLocale(locale)),
          ),
        )
        .where(and(eq(documents.contentType, contentType), eq(documents.isDeleted, false)))
        .orderBy(desc(documents.sourceUpdatedAt), asc(documents.sourcePath))
      return Object.freeze(
        rows.map((row) => summarizePublicDocument(materializePublicDocument(row, locale))),
      )
    })
  }

  async visibleDocumentIds(ids: readonly string[]) {
    return this.#client.database.transaction(async (transaction) => {
      await transaction.execute(sql`SET LOCAL ROLE site_app`)
      const rows = await transaction
        .select({ id: documents.id })
        .from(documents)
        .where(inArray(documents.id, ids))
      return new Set(rows.map((row) => row.id))
    })
  }

  async findByRoute(routePath: string, locale: AppLocale) {
    const validatedRoute = z.string().startsWith('/').min(2).parse(routePath)
    return this.#client.database.transaction(async (transaction) => {
      await transaction.execute(sql`SET LOCAL ROLE site_app`)
      const selection = {
        contentType: documents.contentType,
        id: documents.id,
        localizedMarkdown: documentTranslations.translatedMarkdown,
        localizedLocale: documentTranslations.locale,
        localizedSourceHash: documentTranslations.sourceHash,
        fallbackSegmentCount: documentTranslations.fallbackSegmentCount,
        pendingSegmentCount: documentTranslations.pendingSegmentCount,
        translatedSegmentCount: documentTranslations.translatedSegmentCount,
        translationMemoryHits: documentTranslations.translationMemoryHits,
        rawFrontmatter: documents.rawFrontmatter,
        rawMarkdown: documents.rawMarkdown,
        routePath: documents.routePath,
        sourceHash: documents.sourceHash,
        sourcePath: documents.sourcePath,
        sourceUpdatedAt: documents.sourceUpdatedAt,
        title: documents.title,
        translatedFields: sql<unknown>`to_jsonb(document_translations)->'translated_fields'`,
        fieldSourceHash: sql<string | null>`to_jsonb(document_translations)->>'field_source_hash'`,
      }
      const canonical = await transaction
        .select(selection)
        .from(documents)
        .leftJoin(
          documentTranslations,
          and(
            eq(documentTranslations.documentId, documents.id),
            eq(documentTranslations.locale, requestedTranslationLocale(locale)),
          ),
        )
        .where(and(eq(documents.routePath, validatedRoute), eq(documents.isDeleted, false)))
        .limit(1)
      const direct = canonical[0]
      if (direct) return materializePublicDocument(direct, locale)

      const alias = await transaction
        .select(selection)
        .from(contentAliases)
        .innerJoin(documents, eq(contentAliases.documentId, documents.id))
        .leftJoin(
          documentTranslations,
          and(
            eq(documentTranslations.documentId, documents.id),
            eq(documentTranslations.locale, requestedTranslationLocale(locale)),
          ),
        )
        .where(and(eq(contentAliases.aliasPath, validatedRoute), eq(documents.isDeleted, false)))
        .limit(1)
      const resolved = alias[0]
      return resolved ? materializePublicDocument(resolved, locale) : undefined
    })
  }

  async findRestrictedByRoute(
    routePath: string,
    locale: AppLocale,
    sessionToken?: string,
  ): Promise<RestrictedDocument | undefined> {
    const path = z.string().startsWith('/').min(2).parse(routePath)
    const sessionDigest = sessionToken ? ownerDigest(sessionToken) : null
    return this.#client.database.transaction(async (transaction) => {
      await transaction.execute(sql`SET LOCAL ROLE site_app`)
      const { rows } = await transaction.execute(sql`
        SELECT * FROM app.read_restricted_content(${path}, ${locale}::app.locale, ${sessionDigest})
      `)
      if (rows[0] === undefined) return undefined
      const { document, translation } = restrictedRowSchema.parse(rows[0])
      if (!document) return { state: 'locked' }
      return {
        state: 'authorized',
        document: materializePublicDocument(
          {
            contentType: document.content_type,
            id: document.id,
            rawFrontmatter: document.raw_frontmatter,
            rawMarkdown: document.raw_markdown,
            routePath: document.route_path,
            sourceHash: document.source_hash,
            sourcePath: document.source_path,
            sourceUpdatedAt: document.source_updated_at,
            title: document.title,
            localizedMarkdown: translation?.translated_markdown ?? null,
            localizedLocale: translation?.locale ?? null,
            localizedSourceHash: translation?.source_hash ?? null,
            fallbackSegmentCount: translation?.fallback_segment_count ?? null,
            pendingSegmentCount: translation?.pending_segment_count ?? null,
            translatedSegmentCount: translation?.translated_segment_count ?? null,
            translationMemoryHits: translation?.translation_memory_hits ?? null,
            translatedFields: translation?.translated_fields ?? null,
            fieldSourceHash: translation?.field_source_hash ?? null,
          },
          locale,
        ),
      }
    })
  }

  async readOwnerDataset(datasetKey: 'tech_footprint' | 'weight_loss') {
    return this.#client.database.transaction(async (transaction) => {
      await transaction.execute(sql`SET LOCAL ROLE site_app`)
      const row = (
        await transaction
          .select({
            payload: ownerManagedDatasets.payload,
            revision: ownerManagedDatasets.revision,
          })
          .from(ownerManagedDatasets)
          .where(eq(ownerManagedDatasets.datasetKey, datasetKey))
          .limit(1)
      )[0]
      if (!row) return undefined
      const payload =
        datasetKey === 'tech_footprint'
          ? techFootprintPayloadSchema.parse(row.payload)
          : weightLossPayloadSchema.parse(row.payload)
      return Object.freeze({
        payload,
        revision: z.number().int().nonnegative().parse(row.revision),
      })
    })
  }

  async isReady() {
    try {
      await this.#client.database.transaction(async (transaction) => {
        await transaction.execute(sql`SET LOCAL ROLE site_app`)
        await transaction.execute(sql`SELECT 1`)
      })
      return true
    } catch {
      return false
    }
  }
}

let repository: PublicContentRepository | undefined

export function getPublicContentRepository() {
  repository ??= new PublicContentRepository(z.url().parse(process.env.DATABASE_URL))
  return repository
}
