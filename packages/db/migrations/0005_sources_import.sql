ALTER TABLE "claim" DROP CONSTRAINT "claim_revision";--> statement-breakpoint
DROP INDEX "claim_current";--> statement-breakpoint
ALTER TABLE "external_ref" ADD COLUMN "signals" jsonb;--> statement-breakpoint
CREATE INDEX "claim_external_ref" ON "claim" USING btree ("external_ref_id");--> statement-breakpoint
CREATE UNIQUE INDEX "claim_current" ON "claim" USING btree ("subject_type","subject_id","field_key","source_id",coalesce("external_ref_id", '00000000-0000-0000-0000-000000000000'::uuid)) WHERE "claim"."valid_to" IS NULL;--> statement-breakpoint
ALTER TABLE "claim" ADD CONSTRAINT "claim_revision" UNIQUE NULLS NOT DISTINCT("subject_type","subject_id","field_key","source_id","external_ref_id","source_revision");