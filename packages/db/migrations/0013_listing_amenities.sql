CREATE TABLE "listing_amenities" (
	"external_ref_id" uuid PRIMARY KEY NOT NULL,
	"groups" jsonb NOT NULL,
	"observed_at" timestamp with time zone NOT NULL,
	"run_id" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "listing_amenities" ADD CONSTRAINT "listing_amenities_external_ref_id_external_ref_id_fk" FOREIGN KEY ("external_ref_id") REFERENCES "public"."external_ref"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "listing_amenities" ADD CONSTRAINT "listing_amenities_run_id_import_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."import_run"("id") ON DELETE no action ON UPDATE no action;