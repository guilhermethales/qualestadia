CREATE TABLE "listing_rating" (
	"external_ref_id" uuid PRIMARY KEY NOT NULL,
	"score" numeric(4, 2) NOT NULL,
	"scale" smallint NOT NULL,
	"review_count" integer NOT NULL,
	"subscores" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"observed_at" timestamp with time zone NOT NULL,
	"run_id" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "listing_rating_scale" CHECK ("listing_rating"."scale" IN (5, 10)),
	CONSTRAINT "listing_rating_score" CHECK ("listing_rating"."score" >= 0 AND "listing_rating"."score" <= "listing_rating"."scale"),
	CONSTRAINT "listing_rating_reviews" CHECK ("listing_rating"."review_count" >= 0)
);
--> statement-breakpoint
CREATE TABLE "price_quote" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"external_ref_id" uuid NOT NULL,
	"room_type_id" uuid,
	"kind" text DEFAULT 'quote' NOT NULL,
	"checkin" date NOT NULL,
	"checkout" date NOT NULL,
	"adults" smallint NOT NULL,
	"children" smallint DEFAULT 0 NOT NULL,
	"amount_min" integer NOT NULL,
	"amount_max" integer,
	"per" text NOT NULL,
	"currency" text DEFAULT 'BRL' NOT NULL,
	"taxes_included" text DEFAULT 'unknown' NOT NULL,
	"fees" jsonb,
	"collected_at" timestamp with time zone NOT NULL,
	"valid_until" timestamp with time zone NOT NULL,
	"run_id" uuid,
	CONSTRAINT "price_quote_once" UNIQUE NULLS NOT DISTINCT("external_ref_id","room_type_id","checkin","checkout","adults","children","collected_at"),
	CONSTRAINT "price_quote_kind" CHECK ("price_quote"."kind" IN ('quote', 'observed_range')),
	CONSTRAINT "price_quote_per" CHECK ("price_quote"."per" IN ('total', 'night')),
	CONSTRAINT "price_quote_currency" CHECK ("price_quote"."currency" = 'BRL'),
	CONSTRAINT "price_quote_taxes" CHECK ("price_quote"."taxes_included" IN ('yes', 'no', 'unknown')),
	CONSTRAINT "price_quote_stay" CHECK ("price_quote"."checkout" > "price_quote"."checkin" AND "price_quote"."adults" > 0 AND "price_quote"."children" >= 0),
	CONSTRAINT "price_quote_amount" CHECK ("price_quote"."amount_min" > 0 AND ("price_quote"."amount_max" IS NULL OR "price_quote"."amount_max" >= "price_quote"."amount_min")),
	CONSTRAINT "price_quote_validity" CHECK ("price_quote"."valid_until" > "price_quote"."collected_at")
);
--> statement-breakpoint
CREATE TABLE "property_description" (
	"property_id" uuid PRIMARY KEY NOT NULL,
	"status" text NOT NULL,
	"text" text,
	"model" text NOT NULL,
	"guide_hash" text NOT NULL,
	"input_hash" text NOT NULL,
	"attempts" smallint DEFAULT 1 NOT NULL,
	"review" jsonb,
	"generated_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "property_description_status" CHECK ("property_description"."status" IN ('approved', 'rejected')),
	CONSTRAINT "property_description_text" CHECK ("property_description"."status" <> 'approved' OR "property_description"."text" IS NOT NULL),
	CONSTRAINT "property_description_attempts" CHECK ("property_description"."attempts" >= 1)
);
--> statement-breakpoint
ALTER TABLE "listing_rating" ADD CONSTRAINT "listing_rating_external_ref_id_external_ref_id_fk" FOREIGN KEY ("external_ref_id") REFERENCES "public"."external_ref"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "listing_rating" ADD CONSTRAINT "listing_rating_run_id_import_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."import_run"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_quote" ADD CONSTRAINT "price_quote_external_ref_id_external_ref_id_fk" FOREIGN KEY ("external_ref_id") REFERENCES "public"."external_ref"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_quote" ADD CONSTRAINT "price_quote_room_type_id_room_type_id_fk" FOREIGN KEY ("room_type_id") REFERENCES "public"."room_type"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_quote" ADD CONSTRAINT "price_quote_run_id_import_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."import_run"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "property_description" ADD CONSTRAINT "property_description_property_id_property_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "price_quote_current" ON "price_quote" USING btree ("external_ref_id","valid_until");