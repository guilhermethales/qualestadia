-- Passo 9 (publicação versionada): página 410 conta cliques como page_type 'closed'; histórico dos
-- slugs que já estiveram no ar (fonte dos 301); data de encerramento; coordenada e região das
-- encerradas na versão publicada (ordenar as vizinhas); hash do conteúdo de cada versão.
ALTER TYPE "public"."page_type" ADD VALUE 'closed' BEFORE 'unknown';--> statement-breakpoint
CREATE TABLE "property_public_slug" (
	"destination_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"property_id" uuid NOT NULL,
	"first_published_at" timestamp with time zone NOT NULL,
	"last_published_at" timestamp with time zone NOT NULL,
	CONSTRAINT "property_public_slug_destination_id_slug_pk" PRIMARY KEY("destination_id","slug")
);
--> statement-breakpoint
ALTER TABLE "property" ADD COLUMN "closed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "pub"."closed_property" ADD COLUMN "location" geography(Point,4326);--> statement-breakpoint
ALTER TABLE "pub"."closed_property" ADD COLUMN "region_slug" text;--> statement-breakpoint
ALTER TABLE "publication" ADD COLUMN "content_hash" text;--> statement-breakpoint
ALTER TABLE "property_public_slug" ADD CONSTRAINT "property_public_slug_destination_id_destination_id_fk" FOREIGN KEY ("destination_id") REFERENCES "public"."destination"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "property_public_slug" ADD CONSTRAINT "property_public_slug_property_id_property_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "property_public_slug_property" ON "property_public_slug" USING btree ("property_id");--> statement-breakpoint
ALTER TABLE "property" ADD CONSTRAINT "property_closed_at" CHECK (("property"."status" = 'closed') = ("property"."closed_at" IS NOT NULL));