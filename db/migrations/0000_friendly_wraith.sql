CREATE TABLE "workflow_runs" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text,
	"prompt" text NOT NULL,
	"previous_run_id" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"iterations_used" integer DEFAULT 0 NOT NULL,
	"last_event_index" integer DEFAULT 0 NOT NULL,
	"result_yaml" text,
	"error_message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "workflow_runs" ADD CONSTRAINT "workflow_runs_previous_run_id_workflow_runs_id_fk" FOREIGN KEY ("previous_run_id") REFERENCES "public"."workflow_runs"("id") ON DELETE no action ON UPDATE no action;