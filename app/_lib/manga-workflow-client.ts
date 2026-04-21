"use client";

export type StartInput = {
  prompt: string;
  previousPageYaml?: string;
  userId?: string;
};

export type StartResponse = {
  runId: string;
  eventsUrl: string;
  resultUrl: string;
};

export type ResultResponse = {
  runId: string;
  status:
    | "pending"
    | "running"
    | "succeeded"
    | "failed"
    | "converged"
    | "max_iter";
  iterationsUsed: number;
  yaml: string | null;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
};

export type ProgressEventPhase =
  | "generate"
  | "evaluate"
  | "revise"
  | "load_previous";

export type ProgressEvent =
  | {
      kind: "phase";
      phase: ProgressEventPhase;
      iteration: number;
      startedAt: string;
    }
  | {
      kind: "phase_completed";
      phase: ProgressEventPhase;
      iteration: number;
      durationMs: number;
    }
  | {
      kind: "evaluation";
      iteration: number;
      passed: boolean;
      summary: string;
    }
  | { kind: "error"; message: string }
  | {
      kind: "done";
      status: "converged" | "max_iter" | "failed";
      iterationsUsed: number;
    };

export type ApiIssue = { path: string; message: string };

export class ApiValidationError extends Error {
  readonly status: number;
  readonly issues: ApiIssue[];
  readonly hint?: string;
  constructor(opts: {
    message: string;
    status: number;
    issues?: ApiIssue[];
    hint?: string;
  }) {
    super(opts.message);
    this.name = "ApiValidationError";
    this.status = opts.status;
    this.issues = opts.issues ?? [];
    this.hint = opts.hint;
  }
}

export async function startMangaWorkflow(
  input: StartInput,
): Promise<StartResponse> {
  const res = await fetch("/api/manga-workflows", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    type ErrorPayload = {
      error?: string;
      issues?: ApiIssue[];
      details?: string;
    };
    let payload: ErrorPayload | null = null;
    try {
      payload = (await res.json()) as ErrorPayload;
    } catch {
      payload = null;
    }
    const message = payload?.error ?? `HTTP ${res.status}`;
    throw new ApiValidationError({
      message,
      status: res.status,
      issues: payload?.issues,
      hint: payload?.details,
    });
  }
  return (await res.json()) as StartResponse;
}

export async function fetchMangaResult(runId: string): Promise<ResultResponse> {
  const res = await fetch(`/api/manga-workflows/${runId}/result`, {
    cache: "no-store",
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`fetchMangaResult failed: ${res.status} ${text}`);
  }
  return (await res.json()) as ResultResponse;
}

export type SubscribeOptions = {
  startIndex?: number;
  onError?: (err: Error) => void;
  signal?: AbortSignal;
};

export type Subscription = {
  close: () => void;
};

export function subscribeToMangaEvents(
  runId: string,
  onEvent: (ev: ProgressEvent, index: number) => void,
  opts: SubscribeOptions = {},
): Subscription {
  let closed = false;
  let index = opts.startIndex ?? 0;
  let source: EventSource | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;

  const connect = () => {
    if (closed) return;
    const url = `/api/manga-workflows/${runId}/events?startIndex=${index}`;
    source = new EventSource(url);
    source.onmessage = (msg) => {
      try {
        const data = JSON.parse(msg.data) as ProgressEvent;
        onEvent(data, index);
        index += 1;
        if (data.kind === "done") {
          close();
        }
      } catch (err) {
        opts.onError?.(err instanceof Error ? err : new Error(String(err)));
      }
    };
    source.onerror = () => {
      if (closed) return;
      source?.close();
      source = null;
      retryTimer = setTimeout(connect, 1000);
    };
  };

  const close = () => {
    closed = true;
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    source?.close();
    source = null;
  };

  if (opts.signal) {
    opts.signal.addEventListener("abort", close);
  }
  connect();

  return { close };
}
