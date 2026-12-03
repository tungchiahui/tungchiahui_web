CREATE VIEW app.locked_article_titles WITH (security_barrier = true) AS
SELECT
  d.content_type,
  d.title,
  nullif(t.translated_fields->>'title', '') AS english_title
FROM app.documents AS d
LEFT JOIN app.document_translations AS t
  ON t.document_id = d.id
  AND t.locale = 'en-us'
  AND t.source_hash = d.source_hash
  AND t.field_source_hash IS NOT NULL
WHERE d.content_type IN ('blog', 'wiki')
  AND NOT d.is_deleted
  AND d.raw_frontmatter->>'visibility' = 'private';
--> statement-breakpoint
REVOKE ALL ON app.locked_article_titles FROM PUBLIC, site_content_worker;
--> statement-breakpoint
GRANT SELECT ON app.locked_article_titles TO site_app;
