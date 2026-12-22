ALTER TABLE "destination" ADD COLUMN "publish_requested_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "destination" ADD COLUMN "publish_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "ops_alert" ADD COLUMN "resolved_at" timestamp with time zone;