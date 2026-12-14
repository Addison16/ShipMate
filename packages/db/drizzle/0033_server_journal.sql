CREATE TABLE "server_journal" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"host_id" text NOT NULL,
	"kind" text NOT NULL,
	"at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp (3) with time zone,
	"target" text,
	"code" text,
	"severity" text,
	"summary" text NOT NULL,
	"detail" text,
	"outcome" text,
	"issue_id" uuid
);
--> statement-breakpoint
CREATE INDEX "server_journal_page" ON "server_journal" USING btree ("host_id","at","id");--> statement-breakpoint
CREATE UNIQUE INDEX "server_journal_open" ON "server_journal" USING btree ("host_id","target","code") WHERE "server_journal"."kind" = 'issue' and "server_journal"."ended_at" is null;