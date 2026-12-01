-- The absent field is the legacy public contract. Unexpected values fail closed.
CREATE FUNCTION app.document_is_public(frontmatter jsonb)
RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT NOT (frontmatter ? 'visibility')
    OR frontmatter -> 'visibility' = '"public"'::jsonb
$$;
--> statement-breakpoint
ALTER TABLE app.documents ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY documents_public_content ON app.documents
  FOR SELECT TO site_app USING (NOT is_deleted AND app.document_is_public(raw_frontmatter));
--> statement-breakpoint
CREATE POLICY documents_internal_content ON app.documents
  TO site_content_worker, site_control_api, site_backup USING (true) WITH CHECK (true);
--> statement-breakpoint
ALTER TABLE app.document_translations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY translations_public_content ON app.document_translations
  FOR SELECT TO site_app USING (EXISTS (
    SELECT 1 FROM app.documents WHERE id = document_id
  ));
--> statement-breakpoint
CREATE POLICY translations_internal_content ON app.document_translations
  TO site_content_worker, site_backup USING (true) WITH CHECK (true);
--> statement-breakpoint
ALTER TABLE app.content_aliases ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY aliases_public_content ON app.content_aliases
  FOR SELECT TO site_app USING (EXISTS (
    SELECT 1 FROM app.documents WHERE id = document_id
  ));
--> statement-breakpoint
CREATE POLICY aliases_internal_content ON app.content_aliases
  TO site_content_worker, site_backup USING (true) WITH CHECK (true);
--> statement-breakpoint
ALTER TABLE app.search_documents ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY search_public_content ON app.search_documents
  FOR SELECT TO site_app USING (EXISTS (
    SELECT 1 FROM app.documents WHERE id = document_id
  ));
--> statement-breakpoint
CREATE POLICY search_internal_content ON app.search_documents
  TO site_content_worker, site_backup USING (true) WITH CHECK (true);
--> statement-breakpoint
-- Return one locked marker without metadata, or one authorized document and its locale.
-- Validate the same account status, expiry and password version as the account service.
CREATE FUNCTION app.read_restricted_content(
  requested_path text, requested_locale app.locale, session_digest text
)
RETURNS TABLE (document jsonb, translation jsonb)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  WITH target AS (
    SELECT d.*
    FROM app.documents d
    WHERE (d.route_path = requested_path OR EXISTS (
      SELECT 1 FROM app.content_aliases a
      WHERE a.alias_path = requested_path AND a.document_id = d.id
    ))
      AND NOT d.is_deleted
      AND d.content_type IN ('blog', 'wiki')
      AND NOT app.document_is_public(d.raw_frontmatter)
    ORDER BY (d.route_path = requested_path) DESC
    LIMIT 1
  ), owner_access AS (
    SELECT EXISTS (
      SELECT 1 FROM account_auth.sessions s
      JOIN app.accounts a ON a.id = s.account_id
      WHERE s.token_hash = session_digest AND s.expires_at > statement_timestamp()
        AND a.role = 'owner' AND NOT a.disabled
        AND s.credential_version = encode(sha256(convert_to(a.password_hash, 'UTF8')), 'hex')
    ) AS allowed
  )
  SELECT CASE WHEN access.allowed THEN to_jsonb(d) END,
         CASE WHEN access.allowed THEN to_jsonb(t) END
  FROM target d
  CROSS JOIN owner_access access
  LEFT JOIN app.document_translations t
    ON access.allowed AND t.document_id = d.id AND t.locale = requested_locale
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.read_restricted_content(text, app.locale, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.read_restricted_content(text, app.locale, text) TO site_app;
