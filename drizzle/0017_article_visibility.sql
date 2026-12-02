-- Protect the public database role even when an older Web slot is retained.
ALTER TABLE app.documents ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY documents_public ON app.documents FOR SELECT TO site_app
USING (is_deleted = false AND coalesce(raw_frontmatter->>'visibility', 'public') = 'public');
--> statement-breakpoint
CREATE POLICY documents_worker ON app.documents TO site_content_worker
USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY documents_service_read ON app.documents FOR SELECT TO site_backup, site_control_api
USING (true);
--> statement-breakpoint
ALTER TABLE app.document_translations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY document_translations_public ON app.document_translations FOR SELECT TO site_app
USING (EXISTS (SELECT 1 FROM app.documents AS d WHERE d.id = document_id));
--> statement-breakpoint
CREATE POLICY document_translations_worker ON app.document_translations TO site_content_worker
USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY document_translations_backup ON app.document_translations FOR SELECT TO site_backup
USING (true);
--> statement-breakpoint
CREATE POLICY document_translations_private ON app.document_translations FOR SELECT TO site_control_api
USING (EXISTS (
  SELECT 1 FROM app.documents AS d
  WHERE d.id = document_id AND d.is_deleted = false AND d.raw_frontmatter->>'visibility' = 'private'
));
--> statement-breakpoint
GRANT SELECT ON app.document_translations, app.content_aliases TO site_control_api;
--> statement-breakpoint
ALTER TABLE app.search_documents ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY search_documents_public ON app.search_documents FOR SELECT TO site_app
USING (EXISTS (SELECT 1 FROM app.documents AS d WHERE d.id = document_id));
--> statement-breakpoint
CREATE POLICY search_documents_worker ON app.search_documents TO site_content_worker
USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY search_documents_backup ON app.search_documents FOR SELECT TO site_backup
USING (true);
--> statement-breakpoint
CREATE TABLE app.content_visibility_revision (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  revision bigint NOT NULL DEFAULT 0
);
--> statement-breakpoint
INSERT INTO app.content_visibility_revision DEFAULT VALUES;
--> statement-breakpoint
GRANT SELECT ON app.content_visibility_revision TO site_app, site_backup, site_content_worker;
--> statement-breakpoint
GRANT UPDATE (revision) ON app.content_visibility_revision TO site_content_worker;
--> statement-breakpoint
CREATE FUNCTION app.bump_content_visibility_revision() RETURNS trigger LANGUAGE plpgsql AS $visibility$
BEGIN
  UPDATE app.content_visibility_revision SET revision = revision + 1 WHERE singleton;
  RETURN NULL;
END;
$visibility$;
--> statement-breakpoint
CREATE TRIGGER document_visibility_updated
AFTER UPDATE ON app.documents
FOR EACH ROW WHEN (
  coalesce(OLD.raw_frontmatter->>'visibility', 'public') IS DISTINCT FROM
  coalesce(NEW.raw_frontmatter->>'visibility', 'public')
)
EXECUTE FUNCTION app.bump_content_visibility_revision();
--> statement-breakpoint
CREATE TRIGGER private_document_inserted
AFTER INSERT ON app.documents
FOR EACH ROW WHEN (NEW.raw_frontmatter->>'visibility' = 'private')
EXECUTE FUNCTION app.bump_content_visibility_revision();
