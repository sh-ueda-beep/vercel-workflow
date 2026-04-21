import {
  type AnyPgColumn,
  integer,
  pgTable,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

export const RUN_STATUSES = [
  "pending",
  "running",
  "succeeded",
  "failed",
  "converged",
  "max_iter",
] as const;

export type RunStatus = (typeof RUN_STATUSES)[number];

export const workflowRuns = pgTable("workflow_runs", {
  id: text("id").primaryKey(),
  userId: text("user_id"),
  prompt: text("prompt").notNull(),
  previousRunId: text("previous_run_id").references(
    (): AnyPgColumn => workflowRuns.id,
  ),
  status: text("status", { enum: RUN_STATUSES })
    .notNull()
    .default("pending"),
  iterationsUsed: integer("iterations_used").notNull().default(0),
  lastEventIndex: integer("last_event_index").notNull().default(0),
  resultYaml: text("result_yaml"),
  errorMessage: text("error_message"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export type WorkflowRun = typeof workflowRuns.$inferSelect;
export type NewWorkflowRun = typeof workflowRuns.$inferInsert;
