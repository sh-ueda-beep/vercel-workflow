import { NextResponse, type NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { workflowRuns } from "@/db/schema";

type Context = { params: Promise<{ runId: string }> };

export async function GET(_request: NextRequest, ctx: Context) {
  const { runId } = await ctx.params;
  const rows = await getDb()
    .select()
    .from(workflowRuns)
    .where(eq(workflowRuns.id, runId))
    .limit(1);
  const row = rows[0];
  if (!row) {
    return NextResponse.json({ error: "run not found" }, { status: 404 });
  }
  return NextResponse.json({
    runId: row.id,
    status: row.status,
    iterationsUsed: row.iterationsUsed,
    yaml: row.resultYaml,
    errorMessage: row.errorMessage,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });
}
