CREATE TYPE "public"."risk_rating" AS ENUM('low', 'medium', 'high');--> statement-breakpoint
CREATE TYPE "public"."valuation_tier" AS ENUM('A', 'B', 'C', 'D', 'E');--> statement-breakpoint
CREATE TYPE "public"."zoning_code" AS ENUM('RES', 'COM', 'MU', 'IND', 'GB1', 'SR2-Commercial', 'LI');--> statement-breakpoint
CREATE TABLE "field_import_batches" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"surveyor_user_id" text NOT NULL,
	"package_uuid" text NOT NULL,
	"archive_sha256" text NOT NULL,
	"records_count" integer DEFAULT 0 NOT NULL,
	"photos_count" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'imported' NOT NULL,
	"imported_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "field_inspections" (
	"id" text PRIMARY KEY NOT NULL,
	"batch_id" text NOT NULL,
	"tenant_id" text NOT NULL,
	"parcel_id" text NOT NULL,
	"surveyor_user_id" text NOT NULL,
	"access_status" text NOT NULL,
	"blockage_reason" text,
	"building_condition" text,
	"observed_land_use" text,
	"lat" text NOT NULL,
	"lng" text NOT NULL,
	"geom" geometry(Point, 4326),
	"gnss_accuracy_m" text,
	"survey_timestamp" timestamp DEFAULT now(),
	"notes" text,
	"qa_status" text DEFAULT 'pending_review' NOT NULL,
	"qa_notes" text,
	"qa_reviewed_by" text,
	"qa_reviewed_at" timestamp,
	"evidence_id" text,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "field_observations" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"tenant_id" text NOT NULL,
	"property_id" text NOT NULL,
	"observation_text" text NOT NULL,
	"risk_rating" text NOT NULL,
	"lat" text,
	"lng" text,
	"geom" geometry(Point, 4326),
	"created_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "inspection_photos" (
	"id" text PRIMARY KEY NOT NULL,
	"inspection_id" text NOT NULL,
	"blob_path" text NOT NULL,
	"caption" text,
	"compass_heading_deg" text,
	"sha256_hash" text NOT NULL,
	"photo_timestamp" timestamp DEFAULT now(),
	"created_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "property_leads" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"tenant_id" text NOT NULL,
	"property_id" text NOT NULL,
	"client_name" text NOT NULL,
	"client_contact" text NOT NULL,
	"interest_level" text NOT NULL,
	"notes" text,
	"budget_zar" integer,
	"created_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "property_notes" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"tenant_id" text NOT NULL,
	"property_id" text NOT NULL,
	"title" text NOT NULL,
	"content" text NOT NULL,
	"color" text DEFAULT 'white',
	"is_archived" boolean DEFAULT false NOT NULL,
	"is_pinned" boolean DEFAULT false NOT NULL,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" serial PRIMARY KEY NOT NULL,
	"uid" text NOT NULL,
	"email" text NOT NULL,
	"tenant_id" text,
	"created_at" timestamp DEFAULT now(),
	CONSTRAINT "users_uid_unique" UNIQUE("uid")
);
--> statement-breakpoint
CREATE TABLE "evidence" (
	"id" serial PRIMARY KEY NOT NULL,
	"property_id" integer,
	"query" text NOT NULL,
	"inputs_json" jsonb NOT NULL,
	"outputs_json" jsonb NOT NULL,
	"origin" text NOT NULL,
	"result_type" text NOT NULL,
	"provenance" text NOT NULL,
	"version" text DEFAULT '1.0.0' NOT NULL,
	"tenant_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "properties" (
	"id" serial PRIMARY KEY NOT NULL,
	"uuid" uuid NOT NULL,
	"user_id" text NOT NULL,
	"erf_number" text NOT NULL,
	"geom" geometry(Point, 4326) NOT NULL,
	"zoning" "zoning_code" NOT NULL,
	"current_valuation_zar" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "properties_uuid_unique" UNIQUE("uuid")
);
--> statement-breakpoint
CREATE TABLE "property_observations" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"property_id" integer NOT NULL,
	"observation_text" text NOT NULL,
	"risk_rating" "risk_rating" NOT NULL,
	"geom" geometry(Point, 4326),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "valuation_bands" (
	"id" serial PRIMARY KEY NOT NULL,
	"min_val_zar" bigint NOT NULL,
	"max_val_zar" bigint NOT NULL,
	"tier" "valuation_tier" NOT NULL,
	"residential_rate_factor" numeric(6, 4) NOT NULL,
	"commercial_rate_factor" numeric(6, 4) NOT NULL,
	"rebate_percent" numeric(5, 2) NOT NULL,
	"fixed_water_zar" numeric(10, 2) NOT NULL,
	"fixed_electricity_zar" numeric(10, 2) NOT NULL,
	"fixed_refuse_zar" numeric(10, 2) NOT NULL,
	"description" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "field_inspections" ADD CONSTRAINT "field_inspections_batch_id_field_import_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."field_import_batches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "field_observations" ADD CONSTRAINT "field_observations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_photos" ADD CONSTRAINT "inspection_photos_inspection_id_field_inspections_id_fk" FOREIGN KEY ("inspection_id") REFERENCES "public"."field_inspections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "property_leads" ADD CONSTRAINT "property_leads_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "property_notes" ADD CONSTRAINT "property_notes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "evidence" ADD CONSTRAINT "evidence_property_id_properties_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "property_observations" ADD CONSTRAINT "property_observations_property_id_properties_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."properties"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_field_inspections_geom_gist" ON "field_inspections" USING gist ("geom");--> statement-breakpoint
CREATE INDEX "idx_field_observations_geom_gist" ON "field_observations" USING gist ("geom");--> statement-breakpoint
CREATE INDEX "idx_evidence_property_id" ON "evidence" USING btree ("property_id");--> statement-breakpoint
CREATE INDEX "idx_evidence_tenant_id" ON "evidence" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "idx_evidence_version" ON "evidence" USING btree ("version");--> statement-breakpoint
CREATE INDEX "idx_evidence_tenant_result" ON "evidence" USING btree ("tenant_id","result_type");--> statement-breakpoint
CREATE INDEX "idx_properties_geom_gist" ON "properties" USING gist ("geom");--> statement-breakpoint
CREATE INDEX "idx_properties_user_id" ON "properties" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_properties_erf_number" ON "properties" USING btree ("erf_number");--> statement-breakpoint
CREATE INDEX "idx_property_observations_geom_gist" ON "property_observations" USING gist ("geom");