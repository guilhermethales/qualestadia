CREATE TABLE "google_place" (
	"property_id" uuid PRIMARY KEY NOT NULL,
	"status" text NOT NULL,
	"place_id" text,
	"title" text,
	"category" text,
	"similarity" double precision,
	"distance_m" integer,
	"external_ref_id" uuid,
	"looked_up_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "google_place_status" CHECK ("google_place"."status" IN ('matched', 'pending', 'not_found', 'refused')),
	CONSTRAINT "google_place_matched" CHECK ("google_place"."status" <> 'matched' OR ("google_place"."external_ref_id" IS NOT NULL AND "google_place"."place_id" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "review_summary" (
	"external_ref_id" uuid PRIMARY KEY NOT NULL,
	"status" text NOT NULL,
	"text" text,
	"praises" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"concerns" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"sentiment" double precision,
	"reviews_read" integer NOT NULL,
	"review_ids" jsonb NOT NULL,
	"rating_at" numeric(4, 2) NOT NULL,
	"model" text,
	"guide_hash" text,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"problems" jsonb,
	"generated_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "review_summary_status" CHECK ("review_summary"."status" IN ('approved', 'rejected', 'insufficient')),
	CONSTRAINT "review_summary_text" CHECK ("review_summary"."status" <> 'approved' OR "review_summary"."text" IS NOT NULL),
	CONSTRAINT "review_summary_sentiment" CHECK ("review_summary"."sentiment" IS NULL OR ("review_summary"."sentiment" >= 0 AND "review_summary"."sentiment" <= 1))
);
--> statement-breakpoint
ALTER TABLE "google_place" ADD CONSTRAINT "google_place_property_id_property_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "google_place" ADD CONSTRAINT "google_place_external_ref_id_external_ref_id_fk" FOREIGN KEY ("external_ref_id") REFERENCES "public"."external_ref"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_summary" ADD CONSTRAINT "review_summary_external_ref_id_external_ref_id_fk" FOREIGN KEY ("external_ref_id") REFERENCES "public"."external_ref"("id") ON DELETE no action ON UPDATE no action;