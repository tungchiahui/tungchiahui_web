CREATE VIEW app.locked_article_index WITH (security_barrier = true) AS
SELECT
  d.content_type,
  d.title,
  nullif(t.translated_fields->>'title', '') AS english_title,
  coalesce(
    substring(d.raw_frontmatter->>'date' FROM '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
    substring(source.filename FROM '^[0-9]{4}-[0-9]{2}-[0-9]{2}'),
    to_char(d.source_updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD')
  ) AS display_date,
  CASE WHEN d.content_type = 'wiki' THEN
    encode(sha256(convert_to(coalesce(nullif(split_part(d.source_path, '/', 3), ''), d.source_path), 'UTF8')), 'hex')
  END AS wiki_group,
  d.content_type = 'wiki' AND source.filename = 'index.md' AS wiki_index,
  CASE WHEN d.content_type = 'wiki' THEN
    substring(source.filename FROM '^([0-9]{4}(?:-[0-9]{4})*)-')
  END AS chapter_order
FROM app.documents AS d
CROSS JOIN LATERAL (SELECT regexp_replace(d.source_path, '^.*/', '') AS filename) AS source
LEFT JOIN app.document_translations AS t
  ON t.document_id = d.id
  AND t.locale = 'en-us'
  AND t.source_hash = d.source_hash
  AND t.field_source_hash IS NOT NULL
WHERE d.content_type IN ('blog', 'wiki')
  AND NOT d.is_deleted
  AND d.raw_frontmatter->>'visibility' = 'private';
--> statement-breakpoint
REVOKE ALL ON app.locked_article_index FROM PUBLIC, site_content_worker;
--> statement-breakpoint
GRANT SELECT ON app.locked_article_index TO site_app;
