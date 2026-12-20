CREATE SCHEMA "pub";
--> statement-breakpoint
CREATE SCHEMA "raw";
--> statement-breakpoint
CREATE TYPE "public"."attr_scope" AS ENUM('property', 'room_type', 'location', 'service', 'place');--> statement-breakpoint
CREATE TYPE "public"."attr_unit" AS ENUM('m', 's', 'pct', 'count');--> statement-breakpoint
CREATE TYPE "public"."booking_channel" AS ENUM('booking', 'airbnb', 'official_site', 'booking_engine');--> statement-breakpoint
CREATE TYPE "public"."claim_decision" AS ENUM('suggested', 'accepted', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."claim_subject" AS ENUM('property', 'room_type', 'place', 'region', 'service_offering', 'booking_link', 'media_asset');--> statement-breakpoint
CREATE TYPE "public"."evidence_kind" AS ENUM('url', 'listing', 'dataset', 'owner_message', 'site_visit', 'document');--> statement-breakpoint
CREATE TYPE "public"."filter_kind" AS ENUM('toggle', 'enum_multi', 'range', 'walk_time');--> statement-breakpoint
CREATE TYPE "public"."link_status" AS ENUM('ok', 'broken', 'unknown');--> statement-breakpoint
CREATE TYPE "public"."location_precision" AS ENUM('entrance', 'rooftop', 'listing', 'approx', 'unknown');--> statement-breakpoint
CREATE TYPE "public"."measurement_method" AS ENUM('straight_line', 'route_osm', 'manual');--> statement-breakpoint
CREATE TYPE "public"."measurement_mode" AS ENUM('walk', 'drive', 'boat');--> statement-breakpoint
CREATE TYPE "public"."measurement_state" AS ENUM('yes', 'not_applicable');--> statement-breakpoint
CREATE TYPE "public"."media_license" AS ENUM('demo', 'owner_granted', 'own', 'licensed_ota', 'cc');--> statement-breakpoint
CREATE TYPE "public"."media_status" AS ENUM('pending', 'approved', 'hidden');--> statement-breakpoint
CREATE TYPE "public"."page_type" AS ENUM('property', 'catalog', 'facet', 'poi', 'collection', 'region');--> statement-breakpoint
CREATE TYPE "public"."place_article" AS ENUM('o', 'a', 'os', 'as');--> statement-breakpoint
CREATE TYPE "public"."place_kind" AS ENUM('praca', 'igreja', 'estacao', 'chafariz', 'cais', 'praia', 'embarque', 'supermercado', 'mirante', 'outro');--> statement-breakpoint
CREATE TYPE "public"."place_precision" AS ENUM('exact', 'approx');--> statement-breakpoint
CREATE TYPE "public"."property_kind" AS ENUM('pousada', 'hotel', 'chale', 'hostel', 'casa');--> statement-breakpoint
CREATE TYPE "public"."property_status" AS ENUM('draft', 'published', 'hidden', 'closed', 'merged');--> statement-breakpoint
CREATE TYPE "public"."proposal_status" AS ENUM('open', 'accepted', 'rejected', 'superseded');--> statement-breakpoint
CREATE TYPE "public"."provided_by" AS ENUM('property', 'third_party');--> statement-breakpoint
CREATE TYPE "public"."region_kind" AS ENUM('centro_historico', 'bairro', 'arredores', 'praia', 'municipio');--> statement-breakpoint
CREATE TYPE "public"."run_status" AS ENUM('running', 'completed', 'failed', 'held', 'promoted');--> statement-breakpoint
CREATE TYPE "public"."slope_class" AS ENUM('flat', 'gentle', 'steep');--> statement-breakpoint
CREATE TYPE "public"."tri_state" AS ENUM('yes', 'no', 'unknown', 'not_applicable');--> statement-breakpoint
CREATE TYPE "public"."value_type" AS ENUM('boolean', 'enum', 'number');--> statement-breakpoint
CREATE TABLE "destination" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"area" geography(MultiPolygon,4326),
	"current_publication_id" bigint,
	"slope_flat_max_pct" integer DEFAULT 5 NOT NULL,
	"slope_gentle_max_pct" integer DEFAULT 10 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "destination_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "destination_municipality" (
	"destination_id" uuid NOT NULL,
	"uf" text NOT NULL,
	"name" text NOT NULL,
	"ibge" integer,
	CONSTRAINT "destination_municipality_destination_id_uf_name_pk" PRIMARY KEY("destination_id","uf","name")
);
--> statement-breakpoint
CREATE TABLE "place" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"destination_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"kind" "place_kind" NOT NULL,
	"location" geography(Point,4326) NOT NULL,
	"precision" "place_precision" NOT NULL,
	"area" geography(MultiPolygon,4326),
	"is_anchor" boolean DEFAULT false NOT NULL,
	"osm_ref" text,
	"article" "place_article",
	"description" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "place_destination_id_slug_unique" UNIQUE("destination_id","slug")
);
--> statement-breakpoint
CREATE TABLE "region" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"destination_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"kind" "region_kind" NOT NULL,
	"description" text,
	"area" geography(MultiPolygon,4326),
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "region_destination_id_slug_unique" UNIQUE("destination_id","slug")
);
--> statement-breakpoint
CREATE TABLE "route" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"destination_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"path" geography(LineString,4326) NOT NULL,
	CONSTRAINT "route_destination_id_slug_unique" UNIQUE("destination_id","slug")
);
--> statement-breakpoint
CREATE TABLE "booking_link" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"property_id" uuid NOT NULL,
	"room_type_id" uuid,
	"external_ref_id" uuid,
	"channel" "booking_channel" NOT NULL,
	"url" text NOT NULL,
	"status" "link_status" DEFAULT 'unknown' NOT NULL,
	"verified_at" timestamp with time zone,
	"checked_at" timestamp with time zone,
	"utm" boolean DEFAULT false NOT NULL,
	"claim_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "booking_link_external_ref_id_unique" UNIQUE("external_ref_id"),
	CONSTRAINT "booking_link_property_id_channel_url_unique" UNIQUE("property_id","channel","url"),
	CONSTRAINT "booking_link_ok_verified" CHECK ("booking_link"."status" <> 'ok' OR "booking_link"."verified_at" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "media_asset" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"property_id" uuid NOT NULL,
	"room_type_id" uuid,
	"storage_key" text,
	"source_id" uuid NOT NULL,
	"origin_url" text,
	"content_hash" text,
	"width" integer,
	"height" integer,
	"alt" text,
	"license" "media_license" NOT NULL,
	"credit" text,
	"license_valid_until" date,
	"status" "media_status" DEFAULT 'pending' NOT NULL,
	"position" smallint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "media_asset_property_id_content_hash_unique" UNIQUE("property_id","content_hash"),
	CONSTRAINT "media_dimensions" CHECK ("media_asset"."width" > 0 AND "media_asset"."height" > 0),
	CONSTRAINT "media_approved_ready" CHECK ("media_asset"."status" <> 'approved' OR ("media_asset"."storage_key" IS NOT NULL AND "media_asset"."width" IS NOT NULL AND "media_asset"."height" IS NOT NULL AND "media_asset"."alt" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "property" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"destination_id" uuid NOT NULL,
	"region_id" uuid,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"kind" "property_kind" NOT NULL,
	"cnpj" text,
	"location" geography(Point,4326),
	"location_precision" "location_precision" DEFAULT 'unknown' NOT NULL,
	"status" "property_status" DEFAULT 'draft' NOT NULL,
	"merged_into_id" uuid,
	"is_demo" boolean DEFAULT false NOT NULL,
	"summary" text,
	"editorial_note" text,
	"highlights" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"sponsored" boolean DEFAULT false NOT NULL,
	"name_claim_id" uuid,
	"location_claim_id" uuid,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "property_destination_id_slug_unique" UNIQUE("destination_id","slug"),
	CONSTRAINT "property_location_precision" CHECK (("property"."location" IS NULL) = ("property"."location_precision" = 'unknown')),
	CONSTRAINT "property_merged" CHECK (("property"."status" = 'merged') = ("property"."merged_into_id" IS NOT NULL)),
	CONSTRAINT "property_not_self_merged" CHECK ("property"."merged_into_id" <> "property"."id")
);
--> statement-breakpoint
CREATE TABLE "room_type" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"property_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"is_whole_unit" boolean DEFAULT false NOT NULL,
	"capacity_adults" smallint,
	"beds" text,
	"access" text,
	"removed_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "room_type_property_id_slug_unique" UNIQUE("property_id","slug"),
	CONSTRAINT "room_capacity" CHECK ("room_type"."capacity_adults" > 0)
);
--> statement-breakpoint
CREATE TABLE "service_offering" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"property_id" uuid NOT NULL,
	"attribute_id" uuid NOT NULL,
	"provided_by" "provided_by" NOT NULL,
	"provider_name" text,
	"place_id" uuid,
	"included" "tri_state" DEFAULT 'unknown' NOT NULL,
	"claim_id" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "service_provider" CHECK ("service_offering"."provided_by" = 'property' OR "service_offering"."provider_name" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "attribute_definition" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" text NOT NULL,
	"scope" "attr_scope" NOT NULL,
	"value_type" "value_type" NOT NULL,
	"label" text NOT NULL,
	"unit" "attr_unit",
	"min_value" numeric,
	"max_value" numeric,
	"evidence_required" boolean DEFAULT true NOT NULL,
	"reverify_months" smallint DEFAULT 12 NOT NULL,
	"derived_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attribute_definition_key_unique" UNIQUE("key"),
	CONSTRAINT "attribute_unit_number" CHECK ("attribute_definition"."unit" IS NULL OR "attribute_definition"."value_type" = 'number')
);
--> statement-breakpoint
CREATE TABLE "attribute_enum_value" (
	"attribute_id" uuid NOT NULL,
	"value" text NOT NULL,
	"label" text NOT NULL,
	"position" smallint DEFAULT 0 NOT NULL,
	CONSTRAINT "attribute_enum_value_attribute_id_value_pk" PRIMARY KEY("attribute_id","value")
);
--> statement-breakpoint
CREATE TABLE "attribute_value" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"attribute_id" uuid NOT NULL,
	"property_id" uuid,
	"room_type_id" uuid,
	"place_id" uuid,
	"state" "tri_state" NOT NULL,
	"value_enum" text,
	"value_num" numeric,
	"claim_id" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attribute_value_one_subject" CHECK (num_nonnulls("attribute_value"."property_id", "attribute_value"."room_type_id", "attribute_value"."place_id") = 1),
	CONSTRAINT "attribute_value_payload" CHECK ("attribute_value"."state" = 'yes' OR ("attribute_value"."value_enum" IS NULL AND "attribute_value"."value_num" IS NULL)),
	CONSTRAINT "attribute_value_single_payload" CHECK ("attribute_value"."value_enum" IS NULL OR "attribute_value"."value_num" IS NULL)
);
--> statement-breakpoint
CREATE TABLE "destination_attribute" (
	"destination_id" uuid NOT NULL,
	"attribute_id" uuid NOT NULL,
	"label" text NOT NULL,
	"filter_kind" "filter_kind",
	"filter_slug" text,
	"filter_value" text,
	"facet_group" text,
	"facet_order" smallint,
	"is_landing" boolean DEFAULT false NOT NULL,
	"landing_slug" text,
	"min_results" smallint DEFAULT 3 NOT NULL,
	"required_for_publish" boolean DEFAULT false NOT NULL,
	CONSTRAINT "destination_attribute_destination_id_attribute_id_pk" PRIMARY KEY("destination_id","attribute_id"),
	CONSTRAINT "destination_attribute_landing" CHECK (NOT "destination_attribute"."is_landing" OR "destination_attribute"."landing_slug" IS NOT NULL),
	CONSTRAINT "destination_attribute_filter_slug" CHECK ("destination_attribute"."filter_kind" IS NULL OR "destination_attribute"."filter_slug" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "place_observation" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"place_id" uuid NOT NULL,
	"attribute_id" uuid NOT NULL,
	"value" text NOT NULL,
	"observed_at" timestamp with time zone NOT NULL,
	"valid_until" timestamp with time zone NOT NULL,
	"claim_id" uuid NOT NULL,
	CONSTRAINT "place_observation_validity" CHECK ("place_observation"."valid_until" > "place_observation"."observed_at")
);
--> statement-breakpoint
CREATE TABLE "place_seasonality" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"place_id" uuid NOT NULL,
	"attribute_id" uuid NOT NULL,
	"months" smallint[] NOT NULL,
	"value" text NOT NULL,
	"note" text,
	"claim_id" uuid NOT NULL,
	CONSTRAINT "seasonality_months" CHECK ("place_seasonality"."months" <@ ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[] AND cardinality("place_seasonality"."months") > 0)
);
--> statement-breakpoint
CREATE TABLE "measurement" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"property_id" uuid NOT NULL,
	"target_place_id" uuid,
	"rule_key" text,
	"mode" "measurement_mode" NOT NULL,
	"method" "measurement_method" NOT NULL,
	"state" "measurement_state" NOT NULL,
	"from_location" geography(Point,4326) NOT NULL,
	"to_location" geography(Point,4326),
	"distance_m" integer,
	"duration_s" integer,
	"ascent_m" integer,
	"descent_m" integer,
	"max_grade_pct" numeric(5, 2),
	"slope_class" "slope_class",
	"path" geography(LineString,4326),
	"engine_version" text,
	"computed_at" timestamp with time zone NOT NULL,
	"is_current" boolean DEFAULT true NOT NULL,
	"note" text,
	"claim_id" uuid,
	CONSTRAINT "measurement_distance" CHECK ("measurement"."distance_m" >= 0),
	CONSTRAINT "measurement_duration" CHECK ("measurement"."duration_s" >= 0),
	CONSTRAINT "measurement_ascent" CHECK ("measurement"."ascent_m" >= 0),
	CONSTRAINT "measurement_descent" CHECK ("measurement"."descent_m" >= 0),
	CONSTRAINT "measurement_grade" CHECK ("measurement"."max_grade_pct" BETWEEN 0 AND 100),
	CONSTRAINT "measurement_yes_complete" CHECK ("measurement"."state" <> 'yes' OR ("measurement"."target_place_id" IS NOT NULL AND "measurement"."to_location" IS NOT NULL AND ("measurement"."duration_s" IS NOT NULL OR "measurement"."distance_m" IS NOT NULL))),
	CONSTRAINT "measurement_manual_claim" CHECK ("measurement"."method" <> 'manual' OR "measurement"."claim_id" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "place_rule" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"destination_id" uuid NOT NULL,
	"key" text NOT NULL,
	"label" text NOT NULL,
	"place_kind" "place_kind" NOT NULL,
	"conditions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"mode" "measurement_mode" NOT NULL,
	CONSTRAINT "place_rule_destination_id_key_unique" UNIQUE("destination_id","key")
);
--> statement-breakpoint
CREATE TABLE "claim" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"subject_type" "claim_subject" NOT NULL,
	"subject_id" uuid NOT NULL,
	"field_key" text NOT NULL,
	"value" jsonb NOT NULL,
	"value_hash" text NOT NULL,
	"source_id" uuid NOT NULL,
	"external_ref_id" uuid,
	"evidence_id" uuid,
	"source_revision" text NOT NULL,
	"observed_at" timestamp with time zone NOT NULL,
	"decision" "claim_decision" NOT NULL,
	"valid_from" timestamp with time zone NOT NULL,
	"valid_to" timestamp with time zone,
	"verified_by" text,
	"run_id" uuid,
	CONSTRAINT "claim_revision" UNIQUE("subject_type","subject_id","field_key","source_id","source_revision"),
	CONSTRAINT "claim_validity" CHECK ("claim"."valid_to" IS NULL OR "claim"."valid_to" >= "claim"."valid_from")
);
--> statement-breakpoint
CREATE TABLE "evidence" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" "evidence_kind" NOT NULL,
	"url" text,
	"summary" text,
	"storage_key" text,
	"observed_at" timestamp with time zone NOT NULL,
	"recorded_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "external_ref" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_id" uuid NOT NULL,
	"external_id" text NOT NULL,
	"property_id" uuid,
	"room_type_id" uuid,
	"url" text,
	"content_hash" text,
	"first_seen_at" timestamp with time zone,
	"last_seen_at" timestamp with time zone,
	"missing_revisions" integer DEFAULT 0 NOT NULL,
	"last_missing_revision" text,
	"match_method" text,
	"match_score" numeric(4, 3),
	CONSTRAINT "external_ref_source_id_external_id_unique" UNIQUE("source_id","external_id"),
	CONSTRAINT "external_ref_room_needs_property" CHECK ("external_ref"."room_type_id" IS NULL OR "external_ref"."property_id" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "property_merge" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"survivor_id" uuid NOT NULL,
	"absorbed_id" uuid NOT NULL,
	"rule" text NOT NULL,
	"score" numeric(4, 3),
	"moved" jsonb NOT NULL,
	"merged_at" timestamp with time zone DEFAULT now() NOT NULL,
	"undone_at" timestamp with time zone,
	CONSTRAINT "merge_distinct" CHECK ("property_merge"."survivor_id" <> "property_merge"."absorbed_id")
);
--> statement-breakpoint
CREATE TABLE "proposal" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"destination_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"dedupe_key" text NOT NULL,
	"property_id" uuid,
	"payload" jsonb NOT NULL,
	"status" "proposal_status" DEFAULT 'open' NOT NULL,
	"pr_url" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "source" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "source_key_unique" UNIQUE("key")
);
--> statement-breakpoint
CREATE TABLE "collection_def" (
	"destination_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"criteria" jsonb,
	"sort" jsonb,
	"min_results" smallint DEFAULT 3 NOT NULL,
	"source_sha" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "collection_def_destination_id_slug_pk" PRIMARY KEY("destination_id","slug")
);
--> statement-breakpoint
CREATE TABLE "pending_revalidation" (
	"publication_id" bigint PRIMARY KEY NOT NULL,
	"tags" text[] NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_attempt_at" timestamp with time zone,
	"confirmed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "pub"."booking_link" (
	"publication_id" bigint NOT NULL,
	"id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	CONSTRAINT "booking_link_publication_id_id_pk" PRIMARY KEY("publication_id","id")
);
--> statement-breakpoint
CREATE TABLE "pub"."closed_property" (
	"publication_id" bigint NOT NULL,
	"id" uuid NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"closed_at" timestamp with time zone NOT NULL,
	CONSTRAINT "closed_property_publication_id_id_pk" PRIMARY KEY("publication_id","id"),
	CONSTRAINT "pub_closed_slug" UNIQUE("publication_id","slug")
);
--> statement-breakpoint
CREATE TABLE "pub"."destination" (
	"publication_id" bigint PRIMARY KEY NOT NULL,
	"destination_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"is_demo" boolean NOT NULL,
	"regions" jsonb NOT NULL,
	"places" jsonb NOT NULL,
	"generated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pub"."property" (
	"publication_id" bigint NOT NULL,
	"id" uuid NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"region_slug" text NOT NULL,
	"location" geography(Point,4326),
	"data" jsonb NOT NULL,
	CONSTRAINT "property_publication_id_id_pk" PRIMARY KEY("publication_id","id"),
	CONSTRAINT "pub_property_slug" UNIQUE("publication_id","slug"),
	CONSTRAINT "pub_property_data_slug" CHECK ("pub"."property"."data" ->> 'slug' = "pub"."property"."slug")
);
--> statement-breakpoint
CREATE TABLE "pub"."redirect" (
	"publication_id" bigint NOT NULL,
	"from_path" text NOT NULL,
	"to_path" text NOT NULL,
	"code" smallint DEFAULT 301 NOT NULL,
	CONSTRAINT "redirect_publication_id_from_path_pk" PRIMARY KEY("publication_id","from_path"),
	CONSTRAINT "pub_redirect_code" CHECK ("pub"."redirect"."code" IN (301, 308)),
	CONSTRAINT "pub_redirect_not_self" CHECK ("pub"."redirect"."from_path" <> "pub"."redirect"."to_path")
);
--> statement-breakpoint
CREATE TABLE "publication" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"destination_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reason" text NOT NULL,
	"counts" jsonb NOT NULL,
	CONSTRAINT "publication_destination_id" UNIQUE("destination_id","id")
);
--> statement-breakpoint
CREATE TABLE "import_run" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_id" uuid NOT NULL,
	"destination_id" uuid NOT NULL,
	"source_revision" text NOT NULL,
	"status" "run_status" DEFAULT 'running' NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"counts" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"error" text,
	CONSTRAINT "import_run_revision" UNIQUE("source_id","destination_id","source_revision")
);
--> statement-breakpoint
CREATE TABLE "job_event" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "job_event_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"run_id" uuid,
	"job" text NOT NULL,
	"level" text NOT NULL,
	"subject_type" text,
	"subject_id" uuid,
	"message" text NOT NULL,
	"data" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "job_event_level" CHECK ("job_event"."level" IN ('info', 'warn', 'error'))
);
--> statement-breakpoint
CREATE TABLE "outbound_click" (
	"click_id" uuid PRIMARY KEY NOT NULL,
	"booking_link_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"destination_id" uuid NOT NULL,
	"channel" "booking_channel" NOT NULL,
	"page_type" "page_type" NOT NULL,
	"page_slug" text,
	"position" smallint,
	"distinct_id" text,
	"ua_hash" text,
	"is_bot" boolean NOT NULL,
	"is_demo" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "raw"."record" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_id" uuid NOT NULL,
	"run_id" uuid,
	"external_id" text NOT NULL,
	"fetched_at" timestamp with time zone NOT NULL,
	"content_hash" text NOT NULL,
	"payload" jsonb NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "raw_record_content" UNIQUE("source_id","external_id","content_hash")
);
--> statement-breakpoint
ALTER TABLE "destination" ADD CONSTRAINT "destination_current_publication_fk" FOREIGN KEY ("id","current_publication_id") REFERENCES "public"."publication"("destination_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "destination_municipality" ADD CONSTRAINT "destination_municipality_destination_id_destination_id_fk" FOREIGN KEY ("destination_id") REFERENCES "public"."destination"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "place" ADD CONSTRAINT "place_destination_id_destination_id_fk" FOREIGN KEY ("destination_id") REFERENCES "public"."destination"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "region" ADD CONSTRAINT "region_destination_id_destination_id_fk" FOREIGN KEY ("destination_id") REFERENCES "public"."destination"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "route" ADD CONSTRAINT "route_destination_id_destination_id_fk" FOREIGN KEY ("destination_id") REFERENCES "public"."destination"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_link" ADD CONSTRAINT "booking_link_property_id_property_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_link" ADD CONSTRAINT "booking_link_room_type_id_room_type_id_fk" FOREIGN KEY ("room_type_id") REFERENCES "public"."room_type"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_link" ADD CONSTRAINT "booking_link_external_ref_id_external_ref_id_fk" FOREIGN KEY ("external_ref_id") REFERENCES "public"."external_ref"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_link" ADD CONSTRAINT "booking_link_claim_id_claim_id_fk" FOREIGN KEY ("claim_id") REFERENCES "public"."claim"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_asset" ADD CONSTRAINT "media_asset_property_id_property_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_asset" ADD CONSTRAINT "media_asset_room_type_id_room_type_id_fk" FOREIGN KEY ("room_type_id") REFERENCES "public"."room_type"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_asset" ADD CONSTRAINT "media_asset_source_id_source_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."source"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "property" ADD CONSTRAINT "property_destination_id_destination_id_fk" FOREIGN KEY ("destination_id") REFERENCES "public"."destination"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "property" ADD CONSTRAINT "property_region_id_region_id_fk" FOREIGN KEY ("region_id") REFERENCES "public"."region"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "property" ADD CONSTRAINT "property_merged_into_id_property_id_fk" FOREIGN KEY ("merged_into_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "property" ADD CONSTRAINT "property_name_claim_id_claim_id_fk" FOREIGN KEY ("name_claim_id") REFERENCES "public"."claim"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "property" ADD CONSTRAINT "property_location_claim_id_claim_id_fk" FOREIGN KEY ("location_claim_id") REFERENCES "public"."claim"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "room_type" ADD CONSTRAINT "room_type_property_id_property_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_offering" ADD CONSTRAINT "service_offering_property_id_property_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_offering" ADD CONSTRAINT "service_offering_attribute_id_attribute_definition_id_fk" FOREIGN KEY ("attribute_id") REFERENCES "public"."attribute_definition"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_offering" ADD CONSTRAINT "service_offering_place_id_place_id_fk" FOREIGN KEY ("place_id") REFERENCES "public"."place"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_offering" ADD CONSTRAINT "service_offering_claim_id_claim_id_fk" FOREIGN KEY ("claim_id") REFERENCES "public"."claim"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attribute_enum_value" ADD CONSTRAINT "attribute_enum_value_attribute_id_attribute_definition_id_fk" FOREIGN KEY ("attribute_id") REFERENCES "public"."attribute_definition"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attribute_value" ADD CONSTRAINT "attribute_value_attribute_id_attribute_definition_id_fk" FOREIGN KEY ("attribute_id") REFERENCES "public"."attribute_definition"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attribute_value" ADD CONSTRAINT "attribute_value_property_id_property_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attribute_value" ADD CONSTRAINT "attribute_value_room_type_id_room_type_id_fk" FOREIGN KEY ("room_type_id") REFERENCES "public"."room_type"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attribute_value" ADD CONSTRAINT "attribute_value_place_id_place_id_fk" FOREIGN KEY ("place_id") REFERENCES "public"."place"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attribute_value" ADD CONSTRAINT "attribute_value_claim_id_claim_id_fk" FOREIGN KEY ("claim_id") REFERENCES "public"."claim"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attribute_value" ADD CONSTRAINT "attribute_value_enum_fk" FOREIGN KEY ("attribute_id","value_enum") REFERENCES "public"."attribute_enum_value"("attribute_id","value") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "destination_attribute" ADD CONSTRAINT "destination_attribute_destination_id_destination_id_fk" FOREIGN KEY ("destination_id") REFERENCES "public"."destination"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "destination_attribute" ADD CONSTRAINT "destination_attribute_attribute_id_attribute_definition_id_fk" FOREIGN KEY ("attribute_id") REFERENCES "public"."attribute_definition"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "place_observation" ADD CONSTRAINT "place_observation_place_id_place_id_fk" FOREIGN KEY ("place_id") REFERENCES "public"."place"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "place_observation" ADD CONSTRAINT "place_observation_attribute_id_attribute_definition_id_fk" FOREIGN KEY ("attribute_id") REFERENCES "public"."attribute_definition"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "place_observation" ADD CONSTRAINT "place_observation_claim_id_claim_id_fk" FOREIGN KEY ("claim_id") REFERENCES "public"."claim"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "place_seasonality" ADD CONSTRAINT "place_seasonality_place_id_place_id_fk" FOREIGN KEY ("place_id") REFERENCES "public"."place"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "place_seasonality" ADD CONSTRAINT "place_seasonality_attribute_id_attribute_definition_id_fk" FOREIGN KEY ("attribute_id") REFERENCES "public"."attribute_definition"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "place_seasonality" ADD CONSTRAINT "place_seasonality_claim_id_claim_id_fk" FOREIGN KEY ("claim_id") REFERENCES "public"."claim"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "measurement" ADD CONSTRAINT "measurement_property_id_property_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "measurement" ADD CONSTRAINT "measurement_target_place_id_place_id_fk" FOREIGN KEY ("target_place_id") REFERENCES "public"."place"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "measurement" ADD CONSTRAINT "measurement_claim_id_claim_id_fk" FOREIGN KEY ("claim_id") REFERENCES "public"."claim"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "place_rule" ADD CONSTRAINT "place_rule_destination_id_destination_id_fk" FOREIGN KEY ("destination_id") REFERENCES "public"."destination"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claim" ADD CONSTRAINT "claim_source_id_source_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."source"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claim" ADD CONSTRAINT "claim_external_ref_id_external_ref_id_fk" FOREIGN KEY ("external_ref_id") REFERENCES "public"."external_ref"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claim" ADD CONSTRAINT "claim_evidence_id_evidence_id_fk" FOREIGN KEY ("evidence_id") REFERENCES "public"."evidence"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claim" ADD CONSTRAINT "claim_run_id_import_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."import_run"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_ref" ADD CONSTRAINT "external_ref_source_id_source_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."source"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_ref" ADD CONSTRAINT "external_ref_property_id_property_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "external_ref" ADD CONSTRAINT "external_ref_room_type_id_room_type_id_fk" FOREIGN KEY ("room_type_id") REFERENCES "public"."room_type"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "property_merge" ADD CONSTRAINT "property_merge_survivor_id_property_id_fk" FOREIGN KEY ("survivor_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "property_merge" ADD CONSTRAINT "property_merge_absorbed_id_property_id_fk" FOREIGN KEY ("absorbed_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal" ADD CONSTRAINT "proposal_destination_id_destination_id_fk" FOREIGN KEY ("destination_id") REFERENCES "public"."destination"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal" ADD CONSTRAINT "proposal_property_id_property_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "collection_def" ADD CONSTRAINT "collection_def_destination_id_destination_id_fk" FOREIGN KEY ("destination_id") REFERENCES "public"."destination"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pending_revalidation" ADD CONSTRAINT "pending_revalidation_publication_id_publication_id_fk" FOREIGN KEY ("publication_id") REFERENCES "public"."publication"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pub"."booking_link" ADD CONSTRAINT "booking_link_publication_id_publication_id_fk" FOREIGN KEY ("publication_id") REFERENCES "public"."publication"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pub"."booking_link" ADD CONSTRAINT "pub_booking_link_property_fk" FOREIGN KEY ("publication_id","property_id") REFERENCES "pub"."property"("publication_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pub"."closed_property" ADD CONSTRAINT "closed_property_publication_id_publication_id_fk" FOREIGN KEY ("publication_id") REFERENCES "public"."publication"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pub"."destination" ADD CONSTRAINT "destination_publication_id_publication_id_fk" FOREIGN KEY ("publication_id") REFERENCES "public"."publication"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pub"."destination" ADD CONSTRAINT "destination_destination_id_destination_id_fk" FOREIGN KEY ("destination_id") REFERENCES "public"."destination"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pub"."property" ADD CONSTRAINT "property_publication_id_publication_id_fk" FOREIGN KEY ("publication_id") REFERENCES "public"."publication"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pub"."redirect" ADD CONSTRAINT "redirect_publication_id_publication_id_fk" FOREIGN KEY ("publication_id") REFERENCES "public"."publication"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "publication" ADD CONSTRAINT "publication_destination_id_destination_id_fk" FOREIGN KEY ("destination_id") REFERENCES "public"."destination"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_run" ADD CONSTRAINT "import_run_source_id_source_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."source"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_run" ADD CONSTRAINT "import_run_destination_id_destination_id_fk" FOREIGN KEY ("destination_id") REFERENCES "public"."destination"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_event" ADD CONSTRAINT "job_event_run_id_import_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."import_run"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "raw"."record" ADD CONSTRAINT "record_source_id_source_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."source"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "raw"."record" ADD CONSTRAINT "record_run_id_import_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."import_run"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "place_location_gix" ON "place" USING gist ("location");--> statement-breakpoint
CREATE INDEX "place_dest_kind" ON "place" USING btree ("destination_id","kind");--> statement-breakpoint
CREATE INDEX "region_area_gix" ON "region" USING gist ("area");--> statement-breakpoint
CREATE INDEX "booking_link_property" ON "booking_link" USING btree ("property_id");--> statement-breakpoint
CREATE INDEX "media_property" ON "media_asset" USING btree ("property_id","status");--> statement-breakpoint
CREATE INDEX "property_location_gix" ON "property" USING gist ("location");--> statement-breakpoint
CREATE INDEX "property_dest_status" ON "property" USING btree ("destination_id","status");--> statement-breakpoint
CREATE INDEX "service_property" ON "service_offering" USING btree ("property_id");--> statement-breakpoint
CREATE UNIQUE INDEX "av_prop" ON "attribute_value" USING btree ("attribute_id","property_id") WHERE "attribute_value"."property_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "av_room" ON "attribute_value" USING btree ("attribute_id","room_type_id") WHERE "attribute_value"."room_type_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "av_place" ON "attribute_value" USING btree ("attribute_id","place_id") WHERE "attribute_value"."place_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "av_filter_yes" ON "attribute_value" USING btree ("attribute_id","value_enum") WHERE "attribute_value"."state" = 'yes';--> statement-breakpoint
CREATE INDEX "av_property" ON "attribute_value" USING btree ("property_id");--> statement-breakpoint
CREATE INDEX "av_room_type" ON "attribute_value" USING btree ("room_type_id");--> statement-breakpoint
CREATE INDEX "place_observation_current" ON "place_observation" USING btree ("place_id","valid_until");--> statement-breakpoint
CREATE UNIQUE INDEX "measurement_anchor_current" ON "measurement" USING btree ("property_id","target_place_id","mode","method") WHERE "measurement"."is_current" AND "measurement"."rule_key" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "measurement_rule_current" ON "measurement" USING btree ("property_id","rule_key","mode","method") WHERE "measurement"."is_current" AND "measurement"."rule_key" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "measurement_rank" ON "measurement" USING btree ("target_place_id","mode","duration_s") WHERE "measurement"."is_current" AND "measurement"."rule_key" IS NULL;--> statement-breakpoint
CREATE INDEX "measurement_rule" ON "measurement" USING btree ("rule_key","mode","duration_s") WHERE "measurement"."is_current" AND "measurement"."rule_key" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "claim_current" ON "claim" USING btree ("subject_type","subject_id","field_key","source_id") WHERE "claim"."valid_to" IS NULL;--> statement-breakpoint
CREATE INDEX "claim_source" ON "claim" USING btree ("source_id");--> statement-breakpoint
CREATE INDEX "claim_run" ON "claim" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "external_ref_property" ON "external_ref" USING btree ("property_id");--> statement-breakpoint
CREATE INDEX "merge_survivor" ON "property_merge" USING btree ("survivor_id");--> statement-breakpoint
CREATE INDEX "merge_absorbed" ON "property_merge" USING btree ("absorbed_id");--> statement-breakpoint
CREATE UNIQUE INDEX "proposal_open" ON "proposal" USING btree ("destination_id","dedupe_key") WHERE "proposal"."status" = 'open';--> statement-breakpoint
CREATE INDEX "proposal_status" ON "proposal" USING btree ("destination_id","status");--> statement-breakpoint
CREATE INDEX "publication_destination" ON "publication" USING btree ("destination_id","created_at");--> statement-breakpoint
CREATE INDEX "import_run_destination" ON "import_run" USING btree ("destination_id","started_at");--> statement-breakpoint
CREATE INDEX "job_event_created" ON "job_event" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "job_event_run" ON "job_event" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "outbound_click_link" ON "outbound_click" USING btree ("booking_link_id","created_at");--> statement-breakpoint
CREATE INDEX "outbound_click_destination" ON "outbound_click" USING btree ("destination_id","created_at");--> statement-breakpoint
CREATE INDEX "raw_record_expires" ON "raw"."record" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "raw_record_run" ON "raw"."record" USING btree ("run_id");