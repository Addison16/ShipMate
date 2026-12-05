ALTER TABLE "providers" ADD COLUMN "vision" boolean;--> statement-breakpoint
ALTER TABLE "providers" ADD COLUMN "model_vision" jsonb DEFAULT '{}'::jsonb NOT NULL;