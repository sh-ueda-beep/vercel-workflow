import { NextResponse, type NextRequest } from "next/server";
import { getRun } from "workflow/api";
import type { ProgressEvent } from "@/workflows/manga-generation/steps/progress";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ runId: string }> };

export async function GET(request: NextRequest, ctx: Context) {
  const { runId } = await ctx.params;
  const { searchParams } = new URL(request.url);
  const rawStart = searchParams.get("startIndex");

  let startIndex: number | undefined;
  if (rawStart !== null) {
    const n = Number.parseInt(rawStart, 10);
    if (!Number.isFinite(n) || n < 0) {
      return NextResponse.json(
        { error: "startIndex must be >= 0" },
        { status: 400 },
      );
    }
    startIndex = n;
  }

  const run = getRun(runId);
  let readable: ReadableStream<ProgressEvent>;
  try {
    readable = run.getReadable<ProgressEvent>({
      namespace: "progress",
      startIndex,
    });
  } catch {
    return NextResponse.json({ error: "run not found" }, { status: 404 });
  }

  const encoder = new TextEncoder();
  const sseStream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const reader = readable.getReader();
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          const payload = `data: ${JSON.stringify(value)}\n\n`;
          controller.enqueue(encoder.encode(payload));
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        const payload = `event: error\ndata: ${JSON.stringify({ message })}\n\n`;
        controller.enqueue(encoder.encode(payload));
      } finally {
        reader.releaseLock();
        controller.close();
      }
    },
  });

  return new Response(sseStream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
