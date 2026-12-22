CREATE TABLE "ops_alert" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "ops_alert_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"key" text NOT NULL,
	"level" text NOT NULL,
	"destination_id" uuid,
	"title" text NOT NULL,
	"body" text,
	"data" jsonb,
	"occurrences" integer DEFAULT 1 NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"notified_at" timestamp with time zone,
	"notified_occurrences" integer DEFAULT 0 NOT NULL,
	"failed_attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	CONSTRAINT "ops_alert_key_unique" UNIQUE("key"),
	CONSTRAINT "ops_alert_level" CHECK ("ops_alert"."level" IN ('warn', 'error')),
	CONSTRAINT "ops_alert_occurrences" CHECK ("ops_alert"."occurrences" >= 1 AND "ops_alert"."notified_occurrences" <= "ops_alert"."occurrences")
);
--> statement-breakpoint
ALTER TABLE "ops_alert" ADD CONSTRAINT "ops_alert_destination_id_destination_id_fk" FOREIGN KEY ("destination_id") REFERENCES "public"."destination"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ops_alert_pending" ON "ops_alert" USING btree ("last_seen_at") WHERE "ops_alert"."notified_at" IS NULL OR "ops_alert"."last_seen_at" > "ops_alert"."notified_at";