-- PBI-043: additive-only migration for solar/storage telemetry.
-- Hand-trimmed from `drizzle-kit generate` output: this repo has no prior
-- migration history, so the generator baseline-emits every existing table.
-- Only the delta (energy_readings) is applied here; drizzle/meta/0000_snapshot.json
-- still records the full schema so future `generate` runs diff correctly.
-- Precondition: the "users" table already exists in the target database.
CREATE TABLE "energy_readings" (
	"id" serial PRIMARY KEY NOT NULL,
	"property_id" text NOT NULL,
	"user_id" integer NOT NULL,
	"reading_at" timestamp NOT NULL,
	"source" text NOT NULL,
	"consumption_kwh" double precision NOT NULL,
	"production_kwh" double precision,
	"stored_kwh" double precision,
	"created_at" timestamp DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE "energy_readings" ADD CONSTRAINT "energy_readings_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
