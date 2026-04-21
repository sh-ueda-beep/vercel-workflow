import { getWritable } from "workflow";

export type ProgressEventPhase = "generate" | "evaluate" | "revise" | "load_previous";

export type ProgressEvent =
  | { kind: "phase"; phase: ProgressEventPhase; iteration: number; startedAt: string }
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

const PROGRESS_NAMESPACE = "progress";

export async function writeProgressEvent(event: ProgressEvent): Promise<void> {
  "use step";
  const writable = getWritable<ProgressEvent>({ namespace: PROGRESS_NAMESPACE });
  const writer = writable.getWriter();
  try {
    await writer.write(event);
  } finally {
    writer.releaseLock();
  }
}

export async function closeProgressStream(): Promise<void> {
  "use step";
  await getWritable<ProgressEvent>({ namespace: PROGRESS_NAMESPACE }).close();
}
