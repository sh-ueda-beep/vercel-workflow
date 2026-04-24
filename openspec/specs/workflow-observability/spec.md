# workflow-observability Specification

## Purpose
TBD - created by archiving change manga-generation-workflow. Update Purpose after archive.
## Requirements
### Requirement: progress ストリームの namespace

システムは workflow run の進捗を `getWritable<ProgressEvent>({ namespace: "progress" })` で SHALL 公開する。`ProgressEvent` の型は以下:

```ts
type ProgressEvent =
  | { kind: "phase"; phase: "generate" | "evaluate" | "revise"; iteration: number; startedAt: string }
  | { kind: "phase_completed"; phase: "generate" | "evaluate" | "revise"; iteration: number; durationMs: number }
  | { kind: "evaluation"; iteration: number; passed: boolean; summary: string }
  | { kind: "error"; message: string }
  | { kind: "done"; status: "converged" | "max_iter" | "failed"; iterationsUsed: number };
```

すべての書き込みは step 内で実行され、書き込み後は `writer.releaseLock()` を必ず呼ぶ。

#### Scenario: phase イベントの発行
- **WHEN** `generateMangaYaml` step が開始される直前
- **THEN** `progress` stream に `{ kind: "phase", phase: "generate", iteration: 0, startedAt: <ISO8601> }` が書き込まれる

#### Scenario: 最終 done イベント
- **WHEN** ワークフローが正常終了する
- **THEN** `progress` stream に `{ kind: "done", status: "converged" | "max_iter", iterationsUsed: N }` が書き込まれ、stream が `close()` される

### Requirement: SSE エンドポイント `GET /api/manga-workflows/[runId]/events`

システムは `GET /api/manga-workflows/[runId]/events?startIndex=<N>` で `progress` stream を `text/event-stream`（SSE）として SHALL 返す。実装は `getRun(runId).getReadable({ namespace: "progress", startIndex })` を元にする。

#### Scenario: 初回接続
- **WHEN** クライアントが `GET /api/manga-workflows/<runId>/events` を開く（startIndex 未指定）
- **THEN** サーバは先頭から全 ProgressEvent を SSE 形式で返す

#### Scenario: 再接続
- **WHEN** クライアントが `?startIndex=15` を指定して再接続する
- **THEN** サーバは index 15 以降の ProgressEvent のみを返す

#### Scenario: 無効な runId
- **WHEN** 存在しない `runId` を指定する
- **THEN** サーバは HTTP 404 と `{ error: "run not found" }` を返す

#### Scenario: 負の startIndex を拒否
- **WHEN** `?startIndex=-5` が指定される
- **THEN** サーバは HTTP 400 と `{ error: "startIndex must be >= 0" }` を返す（D2 の trade-off で明示した制約）

### Requirement: 結果取得エンドポイント `GET /api/manga-workflows/[runId]/result`

システムは `GET /api/manga-workflows/[runId]/result` でワークフローの最終結果を JSON で SHALL 返す。レスポンス形式:

```json
{
  "runId": "<runId>",
  "status": "pending" | "running" | "succeeded" | "failed" | "converged" | "max_iter",
  "iterationsUsed": 0,
  "yaml": "<YAML 文字列>" | null,
  "errorMessage": "<string>" | null,
  "createdAt": "<ISO8601>",
  "updatedAt": "<ISO8601>"
}
```

この endpoint は SDK 側 `getRun(runId)` の状態と `workflow_runs` テーブルの両方を参照し、乖離時は SDK を真として再同期する。

#### Scenario: 実行中の取得
- **WHEN** ワークフローがまだ実行中で、クライアントが result を GET する
- **THEN** `status: "running"`、`yaml: null` を返す（エラーにはしない）

#### Scenario: 完了時の取得
- **WHEN** ワークフローが `converged` で終了している
- **THEN** `status: "converged"`、`yaml` に最終 YAML 文字列、`iterationsUsed` が入る

### Requirement: 一覧取得エンドポイント `GET /api/manga-workflows`

システムは `GET /api/manga-workflows` で現在の run 一覧を `workflow_runs` テーブルから SHALL 返す。クエリパラメータ:

- `limit`: integer（既定 20、最大 100）
- `status`: 上記 status の 1 つ（任意、フィルタ）
- `userId`: string（任意、認可導入後は session から必須）

並び順は `createdAt DESC`。

#### Scenario: 既定の一覧取得
- **WHEN** パラメータ無しで GET する
- **THEN** 最新 20 件の run が `createdAt` 降順で返る

#### Scenario: status フィルタ
- **WHEN** `?status=converged` を指定
- **THEN** `status = "converged"` の run のみが返る

### Requirement: Stream lock の管理

システムは `getWritable` の writer を取得した step が、書き込み完了後に `writer.releaseLock()` を必ず SHALL 呼ぶ。`try/finally` で保証する。

#### Scenario: 通常フロー
- **WHEN** step が書き込みを完了する
- **THEN** `writer.releaseLock()` が呼ばれ、step の HTTP リクエストが即時終了する

#### Scenario: 書き込み中に例外
- **WHEN** `writer.write()` が例外を投げる
- **THEN** `finally` 節で `writer.releaseLock()` が呼ばれ、リソースがリークしない

### Requirement: クライアント向けヘルパーの提供

システムは `app/` 配下（または共有 module）にクライアント向けヘルパーを SHALL 提供する:

- `startMangaWorkflow(input): Promise<{ runId, eventsUrl, resultUrl }>`
- `subscribeToMangaEvents(runId, onEvent, opts?: { startIndex? })`: EventSource を開き `ProgressEvent` を流す
- `fetchMangaResult(runId): Promise<ResultResponse>`

このヘルパーを使うことで、UI コンポーネントはワークフロー起動・購読・結果取得を統一された API で扱える。

#### Scenario: subscribe の再接続
- **WHEN** ネットワーク切断後にクライアントが `subscribeToMangaEvents` を再呼び出しする
- **THEN** 内部的に最後に受信した index を保持し、`?startIndex=<最終 index + 1>` で再接続する

