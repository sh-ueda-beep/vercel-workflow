import { getWorkflowMetadata } from "workflow";
import { stringify as stringifyYaml } from "yaml";
import type { MangaYaml, EvaluationResult, PreviousPage } from "./schema";
import {
  parsePreviousPageYaml,
  registerRun,
  updateRunStatus,
  writeResult,
} from "./steps/registry";
import {
  closeProgressStream,
  writeProgressEvent,
} from "./steps/progress";
import { generateMangaYaml } from "./steps/generateYaml";
import { evaluateMangaYaml } from "./steps/evaluateYaml";
import { reviseMangaYaml } from "./steps/reviseYaml";

export type MangaWorkflowInput = {
  prompt: string;
  previousPageYaml?: string;
  userId?: string;
};

export type MangaWorkflowOutput = {
  runId: string;
  yaml: MangaYaml;
  yamlString: string;
  iterationsUsed: number;
  status: "converged" | "max_iter";
  lastEvaluation: EvaluationResult;
};

// process.env はワークフローのサンドボックスでは非決定要素扱いのため step 内で読む
const getMaxIter = async (): Promise<number> => {
  "use step";
  const raw = process.env.MANGA_MAX_REVISION_ITER;
  const parsed = raw === undefined ? 2 : Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 2;
};

// ワークフロー本体の `new Date()` は replay 決定性のため値が固定化される。
// 進捗イベントに実時刻（フェーズごとに異なる値）を載せるには step 内で取得する必要がある。
const nowIso = async (): Promise<string> => {
  "use step";
  return new Date().toISOString();
};

const serializeYaml = async (yaml: MangaYaml): Promise<string> => {
  "use step";
  return stringifyYaml(yaml);
};

export async function mangaGenerationWorkflow(
  input: MangaWorkflowInput,
): Promise<MangaWorkflowOutput> {
  "use workflow";

  const { workflowRunId: runId } = getWorkflowMetadata();
  const maxIter = await getMaxIter();

  await registerRun({
    runId,
    prompt: input.prompt,
    userId: input.userId,
  });

  try {
    let previousPage: PreviousPage | undefined;
    if (input.previousPageYaml) {
      const t0 = await nowIso();
      await writeProgressEvent({
        kind: "phase",
        phase: "load_previous",
        iteration: 0,
        startedAt: t0,
      });
      previousPage = await parsePreviousPageYaml({
        yaml: input.previousPageYaml,
      });
      await writeProgressEvent({
        kind: "phase_completed",
        phase: "load_previous",
        iteration: 0,
        durationMs: 0,
      });
    }

    const genStart = await nowIso();
    await writeProgressEvent({
      kind: "phase",
      phase: "generate",
      iteration: 0,
      startedAt: genStart,
    });
    let yaml = await generateMangaYaml({ prompt: input.prompt, previousPage });
    await writeProgressEvent({
      kind: "phase_completed",
      phase: "generate",
      iteration: 0,
      durationMs: 0,
    });

    let iter = 0;
    let lastEvaluation: EvaluationResult;

    while (true) {
      const evalStart = await nowIso();
      await writeProgressEvent({
        kind: "phase",
        phase: "evaluate",
        iteration: iter,
        startedAt: evalStart,
      });
      lastEvaluation = await evaluateMangaYaml({ yaml, previousPage });
      await writeProgressEvent({
        kind: "phase_completed",
        phase: "evaluate",
        iteration: iter,
        durationMs: 0,
      });
      await writeProgressEvent({
        kind: "evaluation",
        iteration: iter,
        passed: lastEvaluation.passed,
        summary: lastEvaluation.summary,
      });

      if (lastEvaluation.passed) break;
      if (iter >= maxIter) break;

      const revStart = await nowIso();
      await writeProgressEvent({
        kind: "phase",
        phase: "revise",
        iteration: iter + 1,
        startedAt: revStart,
      });
      yaml = await reviseMangaYaml({
        yaml,
        critique: lastEvaluation,
        previousPage,
      });
      await writeProgressEvent({
        kind: "phase_completed",
        phase: "revise",
        iteration: iter + 1,
        durationMs: 0,
      });
      iter += 1;
      await updateRunStatus({
        runId,
        status: "running",
        iterationsUsed: iter,
      });
    }

    const finalStatus: "converged" | "max_iter" = lastEvaluation.passed
      ? "converged"
      : "max_iter";
    const yamlString = await serializeYaml(yaml);

    await writeResult({
      runId,
      yaml: yamlString,
      status: finalStatus,
      iterationsUsed: iter,
    });
    await writeProgressEvent({
      kind: "done",
      status: finalStatus,
      iterationsUsed: iter,
    });
    await closeProgressStream();

    return {
      runId,
      yaml,
      yamlString,
      iterationsUsed: iter,
      status: finalStatus,
      lastEvaluation,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await updateRunStatus({
      runId,
      status: "failed",
      errorMessage: message,
    });
    await writeProgressEvent({ kind: "error", message });
    await writeProgressEvent({
      kind: "done",
      status: "failed",
      iterationsUsed: 0,
    });
    await closeProgressStream();
    throw err;
  }
}
