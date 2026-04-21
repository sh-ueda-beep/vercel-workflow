import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { parse as parseYaml } from "yaml";
import { start } from "workflow/api";
import { mangaGenerationWorkflow } from "@/workflows/manga-generation";
import { PreviousPageSchema } from "@/workflows/manga-generation/schema";
import { listRuns } from "@/db/queries";
import { RUN_STATUSES, type RunStatus } from "@/db/schema";

const StartInputSchema = z.object({
  prompt: z.string().min(1),
  previousPageYaml: z.string().min(1).optional(),
  userId: z.string().min(1).optional(),
});

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "invalid JSON body" },
      { status: 400 },
    );
  }
  const parsed = StartInputSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "invalid input", details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  // `previousPageYaml` はワークフロー側の step (`parsePreviousPageYaml`) でも検証されるが、
  // クライアントに同期的に HTTP 400（詳細付き）を返すためここで先行検証する。
  // step 側で失敗させた場合はワークフローが起動してから非同期に failed になり、
  // API レスポンス自体は 202 で返ってしまうため UX が悪い。
  if (parsed.data.previousPageYaml) {
    let parsedYaml: unknown;
    try {
      parsedYaml = parseYaml(parsed.data.previousPageYaml);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return NextResponse.json(
        { error: "invalid previousPageYaml", details: message },
        { status: 400 },
      );
    }
    const shape = PreviousPageSchema.safeParse(parsedYaml);
    if (!shape.success) {
      return NextResponse.json(
        {
          error: "previousPageYaml schema mismatch",
          issues: shape.error.issues.map((i) => ({
            path: i.path.map(String).join("."),
            message: i.message,
          })),
        },
        { status: 400 },
      );
    }
  }

  // `start()` は runId 発行までを待つだけで、ワークフロー本体の完了は待たない。
  // クライアントは返却される eventsUrl / resultUrl を使って進捗購読・結果取得する（レスポンスは 202 Accepted）。
  const run = await start(mangaGenerationWorkflow, [parsed.data]);
  const runId = run.runId;

  const origin = new URL(request.url).origin;
  return NextResponse.json(
    {
      runId,
      eventsUrl: `${origin}/api/manga-workflows/${runId}/events`,
      resultUrl: `${origin}/api/manga-workflows/${runId}/result`,
    },
    { status: 202 },
  );
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const rawLimit = searchParams.get("limit");
  const rawStatus = searchParams.get("status");
  const userId = searchParams.get("userId") ?? undefined;

  const limit = rawLimit ? Number.parseInt(rawLimit, 10) : undefined;
  if (rawLimit && (!Number.isFinite(limit) || (limit ?? 0) <= 0)) {
    return NextResponse.json({ error: "limit must be a positive integer" }, { status: 400 });
  }
  let status: RunStatus | undefined;
  if (rawStatus) {
    if (!(RUN_STATUSES as readonly string[]).includes(rawStatus)) {
      return NextResponse.json(
        { error: `invalid status: ${rawStatus}` },
        { status: 400 },
      );
    }
    status = rawStatus as RunStatus;
  }
  const runs = await listRuns({ limit, status, userId });
  return NextResponse.json({
    runs: runs.map((row) => ({
      runId: row.id,
      status: row.status,
      iterationsUsed: row.iterationsUsed,
      yaml: row.resultYaml,
      errorMessage: row.errorMessage,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    })),
  });
}
