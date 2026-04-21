import { and, desc, eq } from "drizzle-orm";
import { getDb } from "./client";
import { type RunStatus, workflowRuns } from "./schema";

type ListRunsInput = {
  limit?: number;
  status?: RunStatus;
  userId?: string;
};

export async function listRuns(input: ListRunsInput = {}) {
  const limit = Math.max(1, Math.min(100, input.limit ?? 20));
  const filters = [];
  if (input.status) filters.push(eq(workflowRuns.status, input.status));
  if (input.userId) filters.push(eq(workflowRuns.userId, input.userId));
  const where =
    filters.length === 0
      ? undefined
      : filters.length === 1
        ? filters[0]
        : and(...filters);
  const q = getDb()
    .select()
    .from(workflowRuns)
    .orderBy(desc(workflowRuns.createdAt))
    .limit(limit);
  return where ? await q.where(where) : await q;
}
