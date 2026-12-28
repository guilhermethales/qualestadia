CREATE TABLE "pub"."news" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"destination" text NOT NULL,
	"slug" text NOT NULL,
	"day" date NOT NULL,
	"data" jsonb NOT NULL,
	"model" text NOT NULL,
	"withdrawn_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pub_news_slug" UNIQUE("destination","slug"),
	CONSTRAINT "pub_news_day" UNIQUE("destination","day"),
	CONSTRAINT "pub_news_data_slug" CHECK ("pub"."news"."data" ->> 'slug' = "pub"."news"."slug")
);
