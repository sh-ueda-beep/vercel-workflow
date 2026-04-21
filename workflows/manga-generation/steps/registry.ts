import { eq, sql } from "drizzle-orm";
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { parse as parseYaml } from "yaml";
import { FatalError } from "workflow";
import * as schema from "@/db/schema";
import { type RunStatus, workflowRuns } from "@/db/schema";
import {
  MangaYamlSchema,
  PreviousPageSchema,
  type MangaYaml,
  type PreviousPage,
} from "../schema";

type Db = PostgresJsDatabase<typeof schema>;
let cachedDb: Db | null = null;

function getLocalDb(): Db {
  if (cachedDb) return cachedDb;
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  cachedDb = drizzle(postgres(url, { max: 10, idle_timeout: 20 }), { schema });
  return cachedDb;
}

type RegisterRunInput = {
  runId: string;
  prompt: string;
  previousRunId?: string;
  userId?: string;
};

export async function registerRun(input: RegisterRunInput): Promise<void> {
  "use step";
  await getLocalDb()
    .insert(workflowRuns)
    .values({
      id: input.runId,
      prompt: input.prompt,
      previousRunId: input.previousRunId ?? null,
      userId: input.userId ?? null,
      status: "running",
    })
    .onConflictDoNothing({ target: workflowRuns.id });
}

type UpdateRunStatusInput = {
  runId: string;
  status: RunStatus;
  iterationsUsed?: number;
  errorMessage?: string;
};

export async function updateRunStatus(input: UpdateRunStatusInput): Promise<void> {
  "use step";
  const updated = await getLocalDb()
    .update(workflowRuns)
    .set({
      status: input.status,
      iterationsUsed: input.iterationsUsed,
      errorMessage: input.errorMessage,
      updatedAt: new Date(),
    })
    .where(eq(workflowRuns.id, input.runId))
    .returning({ id: workflowRuns.id });
  if (updated.length === 0) {
    throw new FatalError(`updateRunStatus: run not found: ${input.runId}`);
  }
}

type WriteResultInput = {
  runId: string;
  yaml: string;
  status: Extract<RunStatus, "converged" | "max_iter">;
  iterationsUsed: number;
};

export async function writeResult(input: WriteResultInput): Promise<void> {
  "use step";
  await getLocalDb()
    .update(workflowRuns)
    .set({
      resultYaml: input.yaml,
      status: input.status,
      iterationsUsed: input.iterationsUsed,
      updatedAt: new Date(),
    })
    .where(eq(workflowRuns.id, input.runId));
}

type LoadPreviousPageInput = { previousRunId: string };

export async function loadPreviousPage(
  input: LoadPreviousPageInput,
): Promise<MangaYaml> {
  "use step";
  const rows = await getLocalDb()
    .select({
      status: workflowRuns.status,
      resultYaml: workflowRuns.resultYaml,
    })
    .from(workflowRuns)
    .where(eq(workflowRuns.id, input.previousRunId))
    .limit(1);
  const row = rows[0];
  if (!row) {
    throw new FatalError(`previous run not found: ${input.previousRunId}`);
  }
  if (row.status !== "converged" && row.status !== "max_iter") {
    throw new FatalError(
      `previous run not completed: ${input.previousRunId} (status=${row.status})`,
    );
  }
  if (!row.resultYaml) {
    throw new FatalError(`previous run has no result_yaml: ${input.previousRunId}`);
  }
  const parsed = parseYaml(row.resultYaml);
  const result = MangaYamlSchema.safeParse(parsed);
  if (!result.success) {
    throw new FatalError(
      `previous run result_yaml is not valid MangaYaml: ${result.error.message}`,
    );
  }
  return result.data;
}

type ParsePreviousPageYamlInput = { yaml: string };

export async function parsePreviousPageYaml(
  input: ParsePreviousPageYamlInput,
): Promise<PreviousPage> {
  "use step";
  let parsed: unknown;
  try {
    parsed = parseYaml(input.yaml);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new FatalError(`previousPageYaml failed to parse: ${message}`);
  }
  const result = PreviousPageSchema.safeParse(parsed);
  if (!result.success) {
    throw new FatalError(
      `previousPageYaml must contain comic_page as an object: ${result.error.message}`,
    );
  }
  return result.data;
}

export async function incrementLastEventIndex(runId: string): Promise<number> {
  "use step";
  const rows = await getLocalDb()
    .update(workflowRuns)
    .set({
      lastEventIndex: sql`${workflowRuns.lastEventIndex} + 1`,
      updatedAt: new Date(),
    })
    .where(eq(workflowRuns.id, runId))
    .returning({ idx: workflowRuns.lastEventIndex });
  return rows[0]?.idx ?? 0;
}
