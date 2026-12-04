ALTER TABLE "users" ADD COLUMN "cap_counts_plans" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "allowed_crew" jsonb;