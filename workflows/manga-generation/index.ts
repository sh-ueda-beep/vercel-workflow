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

/**
 * 漫画生成ワークフロー本体。
 *
 * 実行フロー:
 *   registerRun
 *     → [optional] load_previous : 前ページ YAML をパース
 *     → generate                 : プライマリモデルで初回 YAML を生成
 *     → loop { evaluate → revise } : 合格または maxIter 到達まで反復
 *     → writeResult + done event : 最終 YAML を DB に保存し progress stream を閉じる
 *
 * 各フェーズは writeProgressEvent で `phase` / `phase_completed` / `evaluation` /
 * `done` / `error` イベントを SSE チャネルに流し、クライアントが進捗購読できる。
 */
export async function mangaGenerationWorkflow(
  input: MangaWorkflowInput,
): Promise<MangaWorkflowOutput> {
  "use workflow";

  const { workflowRunId: runId } = getWorkflowMetadata();
  const maxIter = await getMaxIter();

  // `registerRun` は try-catch の外に置く。もしこの挿入自体が失敗すると DB に行が存在せず、
  // catch 節の `updateRunStatus` は `FatalError("run not found")` を返してしまう（registry.ts 参照）。
  // `registerRun` は `ON CONFLICT DO NOTHING` で冪等なので SDK の step retry に任せて安全。
  await registerRun({
    runId,
    prompt: input.prompt,
    userId: input.userId,
  });

  try {
    // --- Phase: load_previous ---
    // 前ページ YAML が渡されたときだけ実行。文字列を PreviousPage 型にパースし、
    // 以降の generate / evaluate / revise ステップに連続性コンテキストとして渡す。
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

    // --- Phase: generate ---
    // プライマリモデル（BEDROCK_PRIMARY_MODEL_ID）で初回 YAML を生成。previousPage が
    // あれば連続性参照として同梱。生成結果は MangaYamlSchema で検証済みの MangaYaml。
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

    // --- Phase: evaluate → revise ループ ---
    // 各イテレーションで: (1) 評価 → (2) 合格 or 上限ならループ脱出 → (3) 改訂 → iter++。
    let iter = 0;
    let lastEvaluation: EvaluationResult;

    while (true) {
      // 評価: 構造チェック（E1/E5/E6, コード）+ LLM 美学評価（E2/E3/E4/E7, エバリュエータモデル）。
      // 構造チェックで落ちた場合は LLM 呼び出しをスキップしてコストを節約する（evaluateMangaYaml 内）。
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

      // 合格（passed=true）で収束、または改訂上限に達したらループを抜ける
      if (lastEvaluation.passed) break;
      if (iter >= maxIter) break;

      // 改訂: プライマリモデルに「元 YAML + critique」を渡し、完全版 YAML を再生成する
      // （patch ではなく全面書き換え。LLM にとって diff 生成は誤差が大きいため）。
      //
      // revise イベントの iteration は `iter + 1`（次ラウンドの evaluate と同じ番号）にする。
      // `iter` 自身のインクリメントは revise 完了後の下の L+α で行うため、イベント購読側が
      // 「evaluate(n) → revise(n+1) → evaluate(n+1)」の対応を取れるようにしている。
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

    // --- Finalize ---
    // 終了種別（converged = 評価合格 / max_iter = 上限到達）を確定し、最終 YAML を文字列化、
    // DB に result として書き込み、done イベントを流して progress stream を閉じる。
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
    // --- Error path ---
    // generate / evaluate / revise のいずれかが throw した場合の後始末。
    // DB の run status を failed に更新し、progress stream に error イベント + done(failed)
    // を流して閉じた上で、SDK が workflow を失敗として記録できるよう err を再 throw する。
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
