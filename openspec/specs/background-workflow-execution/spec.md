# background-workflow-execution Specification

## Purpose
TBD - created by archiving change manga-generation-workflow. Update Purpose after archive.
## Requirements
### Requirement: `mangaGenerationWorkflow` の定義

システムは `workflows/manga-generation/index.ts` に `mangaGenerationWorkflow` 関数を `"use workflow"` ディレクティブ付きで SHALL 定義する。関数シグネチャは `(input: { prompt: string, previousRunId?: string }) => Promise<{ yaml: MangaYaml, iterationsUsed: number }>`。

#### Scenario: workflow 関数として認識される
- **WHEN** `start(mangaGenerationWorkflow, [input])` が呼ばれる
- **THEN** Workflow SDK は `"use workflow"` 指令を検出し、エラーなく durable 実行を開始する

#### Scenario: previousRunId の解決
- **WHEN** `input.previousRunId` が指定されている
- **THEN** ワークフロー冒頭で `workflow_runs.result_yaml` を読み込む step が実行され、パース結果を `previousPage: MangaYaml` として後続 step に渡す

### Requirement: ステップ境界の分離

システムは以下の step を `workflows/manga-generation/steps/` 配下に分離して SHALL 実装する:

- `generateMangaYaml`（`manga-yaml-generation` 参照）
- `evaluateMangaYaml`（`multi-model-evaluation` 参照）
- `reviseMangaYaml`（`manga-yaml-generation` 参照）
- `loadPreviousPage`（`previousRunId` から `MangaYaml` を復元）
- `writeProgressEvent`（`workflow-observability` 参照）
- `registerRun` / `updateRunStatus` / `writeResult`（`workflow-run-registry` 参照）

workflow 関数内では上記 step の組み合わせのみで処理を記述し、fetch・DB 直叩き・ストリーム操作などの副作用を workflow 関数に直接書いてはならない。

#### Scenario: workflow 関数内の副作用禁止
- **WHEN** workflow 関数内で `getWritable().getWriter().write(...)` を直接呼ぶコードが追加される
- **THEN** Workflow SDK の replay 検証で determinism 違反として検出される（実装者へのリンターエラーもしくはランタイムエラー）

### Requirement: `start()` による非同期起動

システムは `POST /api/manga-workflows` ルートハンドラで `start(mangaGenerationWorkflow, [input])` を呼び、返却される `Run` の `runId` のみを JSON でクライアントへ SHALL 返す。ストリームは起動レスポンスに含めない。

#### Scenario: 起動レスポンスが即時返る
- **WHEN** クライアントが `POST /api/manga-workflows` を送信する
- **THEN** レスポンスは `{ runId, eventsUrl, resultUrl }` 形式の JSON で、ワークフローの完了を待たずに返る（応答時間はワークフロー開始に要する時間のみ）

#### Scenario: eventsUrl と resultUrl の形
- **WHEN** 起動レスポンスを受信する
- **THEN** `eventsUrl = /api/manga-workflows/<runId>/events`、`resultUrl = /api/manga-workflows/<runId>/result` となる

### Requirement: Next.js への Workflow SDK 組み込み

システムは `next.config.ts` を `withWorkflow` でラップし、`"use workflow"` と `"use step"` 指令を SHALL 有効化する。

```ts
import { withWorkflow } from "workflow/next";
export default withWorkflow(nextConfig);
```

#### Scenario: withWorkflow が適用されていない
- **WHEN** `next.config.ts` が `withWorkflow` でラップされていない
- **THEN** `start(mangaGenerationWorkflow, ...)` が `'start' received an invalid workflow function` エラーで失敗する

### Requirement: 決定性の保証

システムは workflow 関数内で以下の非決定性操作を SHALL 行わない:

- 外部 API への直接的な fetch / DB クエリ
- `crypto.randomUUID()` や `Math.random()` の結果を step 外で使用（SDK が fixed 化している場合を除く）
- `process.env` への依存（環境変数参照は step 内で行う）
- タイムスタンプの生成（必要な場合は step 内で生成して返す）

#### Scenario: step 内で環境変数を参照
- **WHEN** `generateMangaYaml` step 内で `process.env.BEDROCK_PRIMARY_MODEL_ID` を参照する
- **THEN** 問題なく動作する（step は full Node.js runtime を持つため）

### Requirement: リトライとエラー処理

システムは step のリトライ戦略を以下で SHALL 構成する:

- 一過性エラー（ネットワーク・429・5xx など）: SDK の既定 retry（最大 3 回）に任せる
- Zod スキーマ違反・認証エラー・恒常的な制約違反: `FatalError` を投げて即時失敗させる
- 改訂上限到達: エラーではなく正常終了として扱う

workflow 関数全体としての例外は `workflow_runs.status = "failed"` と `error_message` を更新して終了する step でキャッチする。

#### Scenario: 3 回リトライしても Bedrock 失敗
- **WHEN** `generateMangaYaml` が 3 回連続で Bedrock エラーを受ける
- **THEN** ワークフローは失敗し、`workflow_runs.status = "failed"`、`error_message` に詳細を記録する

