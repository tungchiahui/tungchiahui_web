CREATE TABLE "health"."activity_records" (
	"kind" text NOT NULL,
	"source_key" text NOT NULL,
	"local_date" date NOT NULL,
	"payload" jsonb NOT NULL,
	"collected_at" timestamp with time zone NOT NULL,
	CONSTRAINT "activity_records_kind_source_key_pk" PRIMARY KEY("kind","source_key"),
	CONSTRAINT "health_activity_records_kind_check" CHECK ("health"."activity_records"."kind" IN ('energy', 'steps', 'workouts', 'heartRate', 'sleep')),
	CONSTRAINT "health_activity_records_payload_check" CHECK (jsonb_typeof("health"."activity_records"."payload") = 'object')
);
--> statement-breakpoint
CREATE TABLE "health"."activity_sync" (
	"kind" text PRIMARY KEY NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"partial" boolean NOT NULL,
	CONSTRAINT "health_activity_sync_kind_check" CHECK ("health"."activity_sync"."kind" IN ('energy', 'steps', 'workouts', 'heartRate', 'sleep'))
);
--> statement-breakpoint
CREATE TABLE "health"."meal_entries" (
	"local_date" date NOT NULL,
	"meal" text NOT NULL,
	"kcal" integer,
	CONSTRAINT "meal_entries_local_date_meal_pk" PRIMARY KEY("local_date","meal"),
	CONSTRAINT "meal_entries_meal_check" CHECK ("health"."meal_entries"."meal" IN ('breakfast', 'lunch', 'dinner', 'snack')),
	CONSTRAINT "meal_entries_kcal_check" CHECK ("health"."meal_entries"."kcal" BETWEEN 0 AND 20000)
);
--> statement-breakpoint
CREATE TABLE "health"."meal_presets" (
	"effective_date" date NOT NULL,
	"meal" text NOT NULL,
	"kcal" integer,
	CONSTRAINT "meal_presets_effective_date_meal_pk" PRIMARY KEY("effective_date","meal"),
	CONSTRAINT "meal_presets_meal_check" CHECK ("health"."meal_presets"."meal" IN ('breakfast', 'lunch', 'dinner', 'snack')),
	CONSTRAINT "meal_presets_kcal_check" CHECK ("health"."meal_presets"."kcal" BETWEEN 0 AND 20000)
);
--> statement-breakpoint
CREATE INDEX "health_activity_records_kind_date_idx" ON "health"."activity_records" USING btree ("kind","local_date");
--> statement-breakpoint
GRANT SELECT ON health.activity_records, health.activity_sync, health.meal_entries, health.meal_presets TO site_control_api, site_backup;
--> statement-breakpoint
GRANT INSERT, UPDATE, DELETE ON health.meal_entries TO site_control_api;
--> statement-breakpoint
GRANT INSERT, UPDATE ON health.meal_presets TO site_control_api;
