CREATE TABLE "hosted_apps" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"owner_id" uuid NOT NULL,
	"conversation_id" uuid,
	"app_key" text NOT NULL,
	"message_id" uuid,
	"title" text NOT NULL,
	"html" text NOT NULL,
	"access" text DEFAULT 'link' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hosted_apps_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
ALTER TABLE "hosted_apps" ADD CONSTRAINT "hosted_apps_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hosted_apps" ADD CONSTRAINT "hosted_apps_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "hosted_apps_owner_idx" ON "hosted_apps" USING btree ("owner_id");