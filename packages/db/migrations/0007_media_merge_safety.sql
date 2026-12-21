ALTER TABLE "media_asset" DROP CONSTRAINT "media_asset_property_id_content_hash_unique";--> statement-breakpoint
ALTER TABLE "media_asset" ADD COLUMN "external_ref_id" uuid;--> statement-breakpoint
ALTER TABLE "media_asset" ADD CONSTRAINT "media_asset_external_ref_id_external_ref_id_fk" FOREIGN KEY ("external_ref_id") REFERENCES "public"."external_ref"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "media_approved_hash" ON "media_asset" USING btree ("property_id","content_hash") WHERE "media_asset"."status" = 'approved';--> statement-breakpoint
CREATE INDEX "media_external_ref" ON "media_asset" USING btree ("external_ref_id");--> statement-breakpoint
-- Fotos gravadas antes desta coluna: o anúncio é o único vínculo da mesma fonte na hospedagem.
UPDATE "media_asset" m SET "external_ref_id" = r."id"
FROM "external_ref" r
WHERE m."external_ref_id" IS NULL AND r."property_id" = m."property_id" AND r."source_id" = m."source_id"
  AND (SELECT count(*) FROM "external_ref" r2 WHERE r2."property_id" = m."property_id" AND r2."source_id" = m."source_id") = 1;
