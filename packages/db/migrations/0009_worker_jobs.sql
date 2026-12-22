ALTER TABLE "property" ADD COLUMN "media_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "external_ref" ADD COLUMN "last_discovered_at" timestamp with time zone;--> statement-breakpoint
-- Descobertas anteriores à coluna: o anúncio veio da busca por cidade quando foi visto pela primeira vez (o ota.verify só relê anúncios já conhecidos).
UPDATE "external_ref" SET "last_discovered_at" = "first_seen_at" WHERE "source_id" IN (SELECT "id" FROM "source" WHERE "key" IN ('booking_coleta', 'airbnb_coleta'));
