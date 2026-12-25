CREATE TABLE "merge_decision" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"destination_id" uuid NOT NULL,
	"source_a" text NOT NULL,
	"external_id_a" text NOT NULL,
	"source_b" text NOT NULL,
	"external_id_b" text NOT NULL,
	"decision" text NOT NULL,
	"decided_by" text NOT NULL,
	"decided_on" text NOT NULL,
	"source_revision" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "merge_decision_kind" CHECK ("merge_decision"."decision" in ('merge', 'separate')),
	CONSTRAINT "merge_decision_order" CHECK (("merge_decision"."source_a" || ':' || "merge_decision"."external_id_a") collate "C" < ("merge_decision"."source_b" || ':' || "merge_decision"."external_id_b") collate "C")
);
--> statement-breakpoint
ALTER TABLE "merge_decision" ADD CONSTRAINT "merge_decision_destination_id_destination_id_fk" FOREIGN KEY ("destination_id") REFERENCES "public"."destination"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "merge_decision_pair" ON "merge_decision" USING btree ("destination_id","source_a","external_id_a","source_b","external_id_b");