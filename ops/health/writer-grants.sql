DO $role$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'site_health_writer') THEN
    CREATE ROLE site_health_writer LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO site_health_writer', current_database());
END
$role$;

GRANT USAGE ON SCHEMA health TO site_health_writer;
GRANT SELECT, INSERT, UPDATE ON health.activity_records, health.activity_sync TO site_health_writer;
