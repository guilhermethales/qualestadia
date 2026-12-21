ALTER TYPE "public"."media_license" ADD VALUE 'ota_listing' BEFORE 'cc';--> statement-breakpoint
ALTER TABLE "media_asset" ADD COLUMN "perceptual_hash" text;--> statement-breakpoint
ALTER TABLE "media_asset" ADD COLUMN "status_reason" text;