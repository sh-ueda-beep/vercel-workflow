"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ApiValidationError,
  fetchMangaResult,
  startMangaWorkflow,
  subscribeToMangaEvents,
  type ApiIssue,
  type ProgressEvent,
  type ResultResponse,
  type Subscription,
} from "../_lib/manga-workflow-client";

type StartError = {
  message: string;
  issues?: ApiIssue[];
  hint?: string;
};

type Observation = {
  runId: string;
  startedAt: string;
  prompt: string;
  previousPageYamlSnippet?: string;
  events: ProgressEvent[];
  liveStatus:
    | "starting"
    | "running"
    | "converged"
    | "max_iter"
    | "failed";
  result: ResultResponse | null;
};

const STATUS_LABEL: Record<string, string> = {
  starting: "起動中",
  running: "実行中",
  pending: "待機中",
  succeeded: "完了",
  converged: "収束",
  max_iter: "上限到達",
  failed: "失敗",
};

const STATUS_COLOR: Record<string, string> = {
  starting: "bg-amber-500",
  running: "bg-blue-500",
  pending: "bg-zinc-400",
  succeeded: "bg-emerald-500",
  converged: "bg-emerald-500",
  max_iter: "bg-orange-500",
  failed: "bg-red-500",
};

const PHASE_LABEL: Record<string, string> = {
  load_previous: "前ページ YAML パース",
  generate: "YAML 生成",
  evaluate: "評価",
  revise: "改訂",
};

function StatusPill({ status }: { status: string }) {
  const color = STATUS_COLOR[status] ?? "bg-zinc-400";
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-black/10 bg-white px-2.5 py-0.5 text-xs font-medium text-zinc-700 dark:border-white/10 dark:bg-zinc-900 dark:text-zinc-200">
      <span className={`h-1.5 w-1.5 rounded-full ${color}`} />
      {STATUS_LABEL[status] ?? status}
    </span>
  );
}

function EventRow({ event }: { event: ProgressEvent }) {
  if (event.kind === "phase") {
    return (
      <div className="flex items-center gap-2 text-sm">
        <span className="inline-block h-2 w-2 rounded-full bg-blue-500" />
        <span className="font-mono text-xs text-zinc-500">iter {event.iteration}</span>
        <span className="font-medium">
          {PHASE_LABEL[event.phase] ?? event.phase} 開始
        </span>
        <span className="text-xs text-zinc-400">
          {new Date(event.startedAt).toLocaleTimeString()}
        </span>
      </div>
    );
  }
  if (event.kind === "phase_completed") {
    return (
      <div className="flex items-center gap-2 text-sm text-zinc-500">
        <span className="inline-block h-2 w-2 rounded-full bg-emerald-500" />
        <span className="font-mono text-xs">iter {event.iteration}</span>
        <span>{PHASE_LABEL[event.phase] ?? event.phase} 完了</span>
      </div>
    );
  }
  if (event.kind === "evaluation") {
    return (
      <div className="flex flex-col gap-1 rounded-md border border-black/10 bg-zinc-50 p-2 text-sm dark:border-white/10 dark:bg-zinc-900/50">
        <div className="flex items-center gap-2">
          <span className="font-mono text-xs text-zinc-500">iter {event.iteration}</span>
          <span className="font-medium">評価</span>
          <span
            className={`rounded-full px-2 py-0.5 text-xs font-medium ${
              event.passed
                ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300"
                : "bg-orange-100 text-orange-700 dark:bg-orange-900/40 dark:text-orange-300"
            }`}
          >
            {event.passed ? "合格" : "要改訂"}
          </span>
        </div>
        {event.summary && (
          <p className="whitespace-pre-wrap text-xs text-zinc-600 dark:text-zinc-400">
            {event.summary}
          </p>
        )}
      </div>
    );
  }
  if (event.kind === "error") {
    return (
      <div className="rounded-md bg-red-50 p-2 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300">
        エラー: {event.message}
      </div>
    );
  }
  if (event.kind === "done") {
    return (
      <div className="flex items-center gap-2 text-sm font-medium">
        <span className="inline-block h-2 w-2 rounded-full bg-zinc-800 dark:bg-zinc-200" />
        完了 ({STATUS_LABEL[event.status] ?? event.status}) ・ 改訂 {event.iterationsUsed} 回
      </div>
    );
  }
  return null;
}

function ObservationCard({
  observation,
  onCopyAsPrevious,
}: {
  observation: Observation;
  onCopyAsPrevious: (yaml: string) => void;
}) {
  const [yamlOpen, setYamlOpen] = useState(false);
  const completed =
    observation.liveStatus === "converged" ||
    observation.liveStatus === "max_iter" ||
    observation.liveStatus === "failed";
  const canUseAsPrev =
    observation.liveStatus === "converged" || observation.liveStatus === "max_iter";
  const yaml = observation.result?.yaml ?? null;

  return (
    <div className="rounded-lg border border-black/10 bg-white p-4 shadow-sm dark:border-white/10 dark:bg-zinc-900">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <StatusPill status={observation.liveStatus} />
            <span className="font-mono text-xs text-zinc-500">
              {observation.runId.slice(0, 16)}…
            </span>
            <span className="text-xs text-zinc-400">
              {new Date(observation.startedAt).toLocaleTimeString()}
            </span>
          </div>
          <p className="mt-2 line-clamp-2 text-sm text-zinc-700 dark:text-zinc-300">
            {observation.prompt}
          </p>
          {observation.previousPageYamlSnippet && (
            <p className="mt-1 truncate text-xs text-zinc-500">
              前ページ YAML: {observation.previousPageYamlSnippet}…
            </p>
          )}
        </div>
        {canUseAsPrev && yaml && (
          <button
            type="button"
            onClick={() => onCopyAsPrevious(yaml)}
            className="rounded-md border border-black/10 bg-zinc-50 px-3 py-1 text-xs font-medium text-zinc-700 transition hover:bg-zinc-100 dark:border-white/10 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
          >
            この YAML を前ページ欄に貼り付け
          </button>
        )}
      </div>

      <div className="mt-3 space-y-1.5 border-t border-black/5 pt-3 dark:border-white/5">
        {observation.events.length === 0 ? (
          <div className="flex items-center gap-2 text-sm text-zinc-500">
            <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-zinc-400" />
            起動中…
          </div>
        ) : (
          observation.events.map((ev, i) => <EventRow key={i} event={ev} />)
        )}
      </div>

      {completed && yaml && (
        <div className="mt-3 border-t border-black/5 pt-3 dark:border-white/5">
          <button
            type="button"
            onClick={() => setYamlOpen((v) => !v)}
            className="text-sm font-medium text-zinc-700 hover:underline dark:text-zinc-300"
          >
            {yamlOpen ? "▾" : "▸"} 最終 YAML を{yamlOpen ? "隠す" : "見る"}
          </button>
          {yamlOpen && (
            <div className="mt-2 flex flex-col gap-2">
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => navigator.clipboard.writeText(yaml)}
                  className="rounded-md border border-black/10 bg-white px-2 py-0.5 text-xs text-zinc-600 hover:bg-zinc-50 dark:border-white/10 dark:bg-zinc-900 dark:text-zinc-400"
                >
                  コピー
                </button>
              </div>
              <pre className="max-h-96 overflow-auto rounded-md bg-zinc-950 p-3 text-xs text-zinc-100">
                {yaml}
              </pre>
            </div>
          )}
        </div>
      )}

      {completed && observation.result?.errorMessage && (
        <div className="mt-3 rounded-md bg-red-50 p-2 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300">
          {observation.result.errorMessage}
        </div>
      )}
    </div>
  );
}

export default function MangaWorkflowStudio() {
  const [prompt, setPrompt] = useState("");
  const [previousPageYaml, setPreviousPageYaml] = useState("");
  const [observations, setObservations] = useState<Observation[]>([]);
  const [recentRuns, setRecentRuns] = useState<ResultResponse[]>([]);
  const [isStarting, setIsStarting] = useState(false);
  const [error, setError] = useState<StartError | null>(null);
  const subsRef = useRef<Map<string, Subscription>>(new Map());

  const refreshRecentRuns = useCallback(async () => {
    try {
      const res = await fetch("/api/manga-workflows?limit=30", {
        cache: "no-store",
      });
      if (!res.ok) return;
      const data = (await res.json()) as { runs: ResultResponse[] };
      setRecentRuns(
        (data.runs ?? []).map((r) => ({
          ...r,
          createdAt: r.createdAt,
          updatedAt: r.updatedAt,
        })),
      );
    } catch (e) {
      console.error(e);
    }
  }, []);

  useEffect(() => {
    const initial = setTimeout(() => {
      void refreshRecentRuns();
    }, 0);
    const t = setInterval(() => {
      void refreshRecentRuns();
    }, 10_000);
    return () => {
      clearTimeout(initial);
      clearInterval(t);
    };
  }, [refreshRecentRuns]);

  useEffect(() => {
    const subs = subsRef.current;
    return () => {
      subs.forEach((s) => s.close());
      subs.clear();
    };
  }, []);

  const handleStart = useCallback(async () => {
    const trimmed = prompt.trim();
    if (!trimmed || isStarting) return;
    setError(null);
    setIsStarting(true);
    try {
      const trimmedYaml = previousPageYaml.trim();
      const start = await startMangaWorkflow({
        prompt: trimmed,
        previousPageYaml: trimmedYaml || undefined,
      });
      const runId = start.runId;
      const obs: Observation = {
        runId,
        startedAt: new Date().toISOString(),
        prompt: trimmed,
        previousPageYamlSnippet: trimmedYaml
          ? trimmedYaml.slice(0, 80)
          : undefined,
        events: [],
        liveStatus: "starting",
        result: null,
      };
      setObservations((prev) => [obs, ...prev]);
      setPrompt("");
      const sub = subscribeToMangaEvents(
        runId,
        (ev) => {
          setObservations((prev) =>
            prev.map((o) => {
              if (o.runId !== runId) return o;
              const next: Observation = {
                ...o,
                events: [...o.events, ev],
              };
              if (ev.kind === "phase") next.liveStatus = "running";
              if (ev.kind === "done") {
                next.liveStatus = ev.status;
                fetchMangaResult(runId)
                  .then((result) => {
                    setObservations((s) =>
                      s.map((r) => (r.runId === runId ? { ...r, result } : r)),
                    );
                    refreshRecentRuns();
                  })
                  .catch(console.error);
              }
              return next;
            }),
          );
        },
        {
          onError: (err) => {
            setObservations((prev) =>
              prev.map((o) =>
                o.runId === runId
                  ? {
                      ...o,
                      events: [
                        ...o.events,
                        { kind: "error", message: err.message },
                      ],
                    }
                  : o,
              ),
            );
          },
        },
      );
      subsRef.current.set(runId, sub);
    } catch (e) {
      if (e instanceof ApiValidationError) {
        setError({ message: e.message, issues: e.issues, hint: e.hint });
      } else {
        setError({ message: e instanceof Error ? e.message : String(e) });
      }
    } finally {
      setIsStarting(false);
    }
  }, [prompt, previousPageYaml, isStarting, refreshRecentRuns]);

  const activeObservations = useMemo(
    () =>
      observations.filter(
        (o) => o.liveStatus === "starting" || o.liveStatus === "running",
      ),
    [observations],
  );

  const copyYamlToPreviousField = useCallback((yaml: string) => {
    setPreviousPageYaml(yaml);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  const copyRunYamlToPreviousField = useCallback(
    async (runId: string) => {
      try {
        const result = await fetchMangaResult(runId);
        if (result.yaml) {
          copyYamlToPreviousField(result.yaml);
        } else {
          setError({
            message: `run ${runId.slice(0, 12)}… に YAML がありません`,
          });
        }
      } catch (e) {
        setError({ message: e instanceof Error ? e.message : String(e) });
      }
    },
    [copyYamlToPreviousField],
  );

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6 lg:px-8">
      <header className="mb-8">
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
          Manga Workflow Studio
        </h1>
        <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
          プロンプトから漫画 YAML をバックグラウンド生成し、別モデルで評価・改訂します。複数の run を並行して走らせても UI はブロックされません。
        </p>
      </header>

      <section className="mb-8 rounded-xl border border-black/10 bg-white p-5 shadow-sm dark:border-white/10 dark:bg-zinc-900">
        <label
          htmlFor="prompt"
          className="text-sm font-medium text-zinc-700 dark:text-zinc-300"
        >
          プロンプト
        </label>
        <textarea
          id="prompt"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="例: 外縁地区を歩く3人の異様な光景。セイが書類を手に任務説明、背景に崩れた建物。"
          rows={4}
          className="mt-2 block w-full resize-y rounded-md border border-black/15 bg-white px-3 py-2 text-sm text-zinc-900 shadow-sm focus:border-zinc-900 focus:outline-none dark:border-white/15 dark:bg-zinc-800 dark:text-zinc-100 dark:focus:border-zinc-200"
        />

        <div className="mt-3">
          <label
            htmlFor="prev"
            className="text-xs font-medium text-zinc-700 dark:text-zinc-300"
          >
            前ページ YAML（任意、E2 連続性評価が有効化）
          </label>
          <textarea
            id="prev"
            value={previousPageYaml}
            onChange={(e) => setPreviousPageYaml(e.target.value)}
            placeholder={`comic_page:
  language: ja
  style: ...
  writing-mode: vertical-rl
  color_mode: 白黒
  aspect_ratio: "2:3"
  instructions: ...
  character_infos:
    - name: ...
      base_prompt: ...
  page_structure:
    - row: 1
      height_ratio: "100%"
      layout_type: ...
      panels: [...]`}
            rows={10}
            className="mt-1 block w-full resize-y rounded-md border border-black/15 bg-white px-3 py-2 font-mono text-xs text-zinc-900 shadow-sm focus:border-zinc-900 focus:outline-none dark:border-white/15 dark:bg-zinc-800 dark:text-zinc-100 dark:focus:border-zinc-200"
          />
          <p className="mt-1 text-xs text-zinc-500">
            トップレベルに <code className="font-mono">comic_page:</code>{" "}
            キーを置いてください。配下のフィールドは自由で、LLM の参考情報として渡されます（E2 連続性評価に使用）。
          </p>
          {previousPageYaml.trim() && (
            <div className="mt-1 flex justify-end">
              <button
                type="button"
                onClick={() => setPreviousPageYaml("")}
                className="text-xs text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"
              >
                クリア
              </button>
            </div>
          )}
        </div>

        <div className="mt-3 flex justify-end">
          <button
            type="button"
            disabled={!prompt.trim() || isStarting}
            onClick={handleStart}
            className="rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
          >
            {isStarting ? "起動中…" : "ワークフロー開始"}
          </button>
        </div>

        {error && (
          <div className="mt-3 rounded-md bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300">
            <p className="font-medium">{error.message}</p>
            {error.hint && (
              <p className="mt-1 text-xs opacity-80">{error.hint}</p>
            )}
            {error.issues && error.issues.length > 0 && (
              <ul className="mt-2 space-y-0.5 text-xs">
                {error.issues.map((iss, i) => (
                  <li key={i} className="font-mono">
                    <span className="font-semibold">
                      {iss.path || "(root)"}
                    </span>
                    : {iss.message}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        <p className="mt-3 text-xs text-zinc-500">
          起動後は即座に runId が発行され、編集を続けながら別 run を並行起動できます。
          {activeObservations.length > 0 && (
            <>
              {" ・"}
              <span className="font-medium text-zinc-700 dark:text-zinc-300">
                実行中: {activeObservations.length}
              </span>
            </>
          )}
        </p>
      </section>

      <section className="mb-8">
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-zinc-500">
          観測中の run
        </h2>
        {observations.length === 0 ? (
          <p className="rounded-md border border-dashed border-black/15 p-6 text-center text-sm text-zinc-500 dark:border-white/15">
            まだありません。プロンプトを入力して開始してください。
          </p>
        ) : (
          <div className="flex flex-col gap-3">
            {observations.map((o) => (
              <ObservationCard
                key={o.runId}
                observation={o}
                onCopyAsPrevious={copyYamlToPreviousField}
              />
            ))}
          </div>
        )}
      </section>

      <section>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-zinc-500">
            過去 run（DB 保存分）
          </h2>
          <button
            type="button"
            onClick={refreshRecentRuns}
            className="text-xs text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"
          >
            再取得
          </button>
        </div>
        {recentRuns.length === 0 ? (
          <p className="rounded-md border border-dashed border-black/15 p-6 text-center text-sm text-zinc-500 dark:border-white/15">
            過去 run がまだありません。
          </p>
        ) : (
          <div className="overflow-hidden rounded-lg border border-black/10 dark:border-white/10">
            <table className="min-w-full divide-y divide-black/10 text-sm dark:divide-white/10">
              <thead className="bg-zinc-50 text-left text-xs uppercase tracking-wider text-zinc-500 dark:bg-zinc-900/50">
                <tr>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-3 py-2 font-medium">runId</th>
                  <th className="px-3 py-2 font-medium">Iter</th>
                  <th className="px-3 py-2 font-medium">作成</th>
                  <th className="px-3 py-2 font-medium" />
                </tr>
              </thead>
              <tbody className="divide-y divide-black/5 bg-white dark:divide-white/5 dark:bg-zinc-900">
                {recentRuns.map((r) => (
                  <tr key={r.runId}>
                    <td className="px-3 py-2">
                      <StatusPill status={r.status} />
                    </td>
                    <td className="px-3 py-2 font-mono text-xs text-zinc-600 dark:text-zinc-400">
                      {r.runId.slice(0, 24)}…
                    </td>
                    <td className="px-3 py-2 text-xs">{r.iterationsUsed}</td>
                    <td className="px-3 py-2 text-xs text-zinc-500">
                      {new Date(r.createdAt).toLocaleString()}
                    </td>
                    <td className="px-3 py-2 text-xs">
                      {(r.status === "converged" || r.status === "max_iter") && (
                        <button
                          type="button"
                          onClick={() => copyRunYamlToPreviousField(r.runId)}
                          className="text-zinc-600 hover:text-zinc-900 hover:underline dark:text-zinc-400 dark:hover:text-zinc-100"
                        >
                          この YAML を前ページ欄に貼り付け
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
