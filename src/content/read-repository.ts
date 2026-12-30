import { and, asc, desc, eq, sql } from 'drizzle-orm'
import { z } from 'zod'

import { techFootprintPayloadSchema, weightLossPayloadSchema } from '../control-plane/contracts'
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

const lockedArticleIndexEntrySchema = z.strictObject({
  title: z.string().min(1),
  canonicalTitle: z.string().min(1),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/u)
    .nullable(),
  wikiGroup: z
    .string()
    .regex(/^[a-f0-9]{64}$/u)
    .nullable(),
  wikiIndex: z.boolean(),
  chapterOrder: z
    .string()
    .regex(/^\d{4}(?:-\d{4})*$/u)
    .nullable(),
})

export type LockedArticleIndexEntry = Readonly<z.infer<typeof lockedArticleIndexEntrySchema>>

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

  constructor(
    connectionString: string,
    private readonly access: 'public' | 'private' = 'public',
  ) {
    this.#client = createDatabaseClient({
      applicationName: 'nextjs-public-content',
      connectionString,
      maxConnections: access === 'private' ? 3 : 10,
      queryTimeoutMilliseconds: 5_000,
    })
  }

  async close() {
    await this.#client.close()
  }

  private get role() {
    return this.access === 'private'
      ? sql`SET LOCAL ROLE site_control_api`
      : sql`SET LOCAL ROLE site_app`
  }

  private get isVisible() {
    return this.access === 'private'
      ? sql`${documents.rawFrontmatter}->>'visibility' = 'private'`
      : sql`coalesce(${documents.rawFrontmatter}->>'visibility', 'public') = 'public'`
  }

  async visibilityRevision() {
    const result = await this.#client.database.transaction(async (transaction) => {
      await transaction.execute(sql`SET LOCAL ROLE site_app`)
      return transaction.execute(sql`SELECT revision::text FROM app.content_visibility_revision`)
    })
    return z.string().regex(/^\d+$/).parse(result.rows[0]?.revision)
  }

  async listLockedTitles(contentType: 'blog' | 'wiki', locale: AppLocale) {
    const result = await this.#client.database.transaction(async (transaction) => {
      await transaction.execute(sql`SET LOCAL ROLE site_app`)
      return transaction.execute(sql`
        SELECT DISTINCT
          CASE WHEN ${locale === 'en-us'} THEN coalesce(english_title, title) ELSE title END AS title
        FROM app.locked_article_titles
        WHERE content_type = ${contentType}
        ORDER BY title
      `)
    })
    return z
      .array(z.object({ title: z.string().min(1) }))
      .parse(result.rows)
      .map(({ title }) => title)
  }

  async listLockedIndex(contentType: 'blog' | 'wiki', locale: AppLocale) {
    const result = await this.#client.database.transaction(async (transaction) => {
      await transaction.execute(sql`SET LOCAL ROLE site_app`)
      return transaction.execute(sql`
        SELECT DISTINCT
          CASE WHEN ${locale === 'en-us'} THEN coalesce(english_title, title) ELSE title END AS title,
          title AS "canonicalTitle",
          display_date AS date,
          wiki_group AS "wikiGroup",
          wiki_index AS "wikiIndex",
          chapter_order AS "chapterOrder"
        FROM app.locked_article_index
        WHERE content_type = ${contentType}
        ORDER BY date DESC NULLS LAST, title, "canonicalTitle", "wikiGroup", "wikiIndex", "chapterOrder"
      `)
    })
    return z.array(lockedArticleIndexEntrySchema).parse(result.rows)
  }

  async list(contentType: ContentType, locale: AppLocale) {
    const rows = await this.#client.database.transaction(async (transaction) => {
      await transaction.execute(this.role)
      return transaction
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
          translatedFields:
            locale === 'en-us'
              ? sql<unknown>`to_jsonb(document_translations)->'translated_fields'`
              : sql<null>`NULL`,
          fieldSourceHash:
            locale === 'en-us'
              ? sql<string | null>`to_jsonb(document_translations)->>'field_source_hash'`
              : sql<null>`NULL`,
        })
        .from(documents)
        .leftJoin(
          documentTranslations,
          and(
            eq(documentTranslations.documentId, documents.id),
            eq(documentTranslations.locale, requestedTranslationLocale(locale)),
          ),
        )
        .where(
          and(
            eq(documents.contentType, contentType),
            eq(documents.isDeleted, false),
            this.isVisible,
          ),
        )
        .orderBy(desc(documents.sourceUpdatedAt), asc(documents.sourcePath))
    })
    return Object.freeze(
      rows.map((row) => summarizePublicDocument(materializePublicDocument(row, locale))),
    )
  }

  async findByRoute(routePath: string, locale: AppLocale) {
    const validatedRoute = z.string().startsWith('/').min(2).parse(routePath)
    return this.#client.database.transaction(async (transaction) => {
      await transaction.execute(this.role)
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
        translatedFields:
          locale === 'en-us'
            ? sql<unknown>`to_jsonb(document_translations)->'translated_fields'`
            : sql<null>`NULL`,
        fieldSourceHash:
          locale === 'en-us'
            ? sql<string | null>`to_jsonb(document_translations)->>'field_source_hash'`
            : sql<null>`NULL`,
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
        .where(
          and(
            eq(documents.routePath, validatedRoute),
            eq(documents.isDeleted, false),
            this.isVisible,
          ),
        )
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
        .where(
          and(
            eq(contentAliases.aliasPath, validatedRoute),
            eq(documents.isDeleted, false),
            this.isVisible,
          ),
        )
        .limit(1)
      const resolved = alias[0]
      return resolved ? materializePublicDocument(resolved, locale) : undefined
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
