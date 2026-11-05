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
	"property_id" text NOT NULL,
	"observation_text" text NOT NULL,
	"risk_rating" text NOT NULL,
	"lat" text,
	"lng" text,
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
	"created_at" timestamp DEFAULT now(),
	CONSTRAINT "users_uid_unique" UNIQUE("uid")
);
--> statement-breakpoint
ALTER TABLE "field_inspections" ADD CONSTRAINT "field_inspections_batch_id_field_import_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."field_import_batches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "field_observations" ADD CONSTRAINT "field_observations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_photos" ADD CONSTRAINT "inspection_photos_inspection_id_field_inspections_id_fk" FOREIGN KEY ("inspection_id") REFERENCES "public"."field_inspections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "property_leads" ADD CONSTRAINT "property_leads_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "property_notes" ADD CONSTRAINT "property_notes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;