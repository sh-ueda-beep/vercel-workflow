## 1. セットアップと依存関係

- [x] 1.1 `npm install ai @ai-sdk/amazon-bedrock zod drizzle-orm postgres yaml` を実行（ランタイム依存）
- [x] 1.2 `npm install -D drizzle-kit` を実行（dev 依存、migration 生成用）
- [x] 1.3 `next.config.ts` を `withWorkflow(nextConfig)` でラップ
- [x] 1.4 `tsconfig.json` の `compilerOptions.plugins` に `{ "name": "workflow" }` を追加（IntelliSense）
- [x] 1.5 `.env.example` に `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `BEDROCK_PRIMARY_MODEL_ID`, `BEDROCK_EVALUATOR_MODEL_ID`, `DATABASE_URL`, `MANGA_MAX_REVISION_ITER` を記載
- [x] 1.6 `.env.local` を作成し、開発用の値を埋める（`.gitignore` 対象を確認）※値は実環境のものに差し替え必要

## 2. Docker Compose と Postgres

- [x] 2.1 `docker-compose.yml` を作成し、`postgres:16-alpine` サービスと `manga_pgdata` volume を定義
- [x] 2.2 `docker compose up -d` でローカル Postgres を起動、`psql` で疎通確認
- [x] 2.3 `drizzle.config.ts` を作成（`schema: "./db/schema.ts"`, `out: "./db/migrations"`, `dialect: "postgresql"`, `dbCredentials`）

## 3. DB レイヤ（Drizzle スキーマとクライアント）

- [x] 3.1 `db/schema.ts` に `workflowRuns` テーブルを定義（id, user_id, prompt, previous_run_id 自己参照 FK, status enum, iterations_used, last_event_index, result_yaml, error_message, created_at, updated_at）
- [x] 3.2 `db/client.ts` に `postgres-js` + Drizzle クライアント初期化を実装。`DATABASE_URL` 未設定時はエラー
- [x] 3.3 `npx drizzle-kit generate` で migration SQL を生成
- [x] 3.4 `npx drizzle-kit migrate` でローカル DB に適用、テーブル作成を確認

## 4. Zod スキーマ定義

- [x] 4.1 `workflows/manga-generation/schema.ts` に `LineSchema`（type, balloon_shape の enum 付き）を定義
- [x] 4.2 `PanelCharacterSchema` を定義（name, panel_position, shot, emotion, facing, pose, camera_proximity, lines 任意）
- [x] 4.3 `PanelSchema` を定義（必須フィールド一式＋ scale 制約、lens_and_lighting 任意、lines 任意）
- [x] 4.4 `RowSchema` を定義（row, height_ratio "NN%", layout_type, panels[]）
- [x] 4.5 `CharacterInfoSchema` を定義（name, base_prompt）
- [x] 4.6 `MangaYamlSchema` を定義（`comic_page` をラッパとしてメタフィールド＋ character_infos ＋ page_structure）
- [x] 4.7 `EvaluationResultSchema` を定義（passed, axes {E1..E7: AxisResult}, summary）。AxisResult の discriminated union を作る

## 5. 構造チェック（評価 E1・E5・E6）

- [x] 5.1 `workflows/manga-generation/evaluators/structural.ts` を作成
- [x] 5.2 E1 読み順整合性の検証関数（Row 昇順、Panel number 連番、page_position 左右と number の整合、Line 読み順逆転）を実装
- [x] 5.3 E5 キャラ整合性の検証関数（未定義キャラ参照、同一 Panel での name 重複）を実装
- [x] 5.4 E6 セリフ種別と吹き出し形状対応の検証関数（type×balloon_shape 対応、instructions 禁則正規表現）を実装
- [x] 5.5 各軸ごとに `{ score, issues }` を返す純関数として実装、`evaluateStructural(yaml): { E1, E5, E6 }` を export

## 6. Bedrock provider ユーティリティ

- [x] 6.1 `workflows/manga-generation/models.ts` に `getPrimaryModel()` / `getEvaluatorModel()` を実装
- [x] 6.2 環境変数未設定時に `FatalError` を投げる
- [x] 6.3 Bedrock の ThrottlingException 以外の恒常エラーを `FatalError` に変換するラッパーを実装

## 7. レジストリ step（DB 書き込み）

- [x] 7.1 `workflows/manga-generation/steps/registry.ts` を作成
- [x] 7.2 `registerRun({ runId, prompt, previousRunId?, userId? })` を `"use step"` で実装、`ON CONFLICT DO NOTHING` で冪等化
- [x] 7.3 `updateRunStatus({ runId, status, iterationsUsed?, errorMessage? })` を実装
- [x] 7.4 `writeResult({ runId, yaml, status })` を実装
- [x] 7.5 `loadPreviousPage({ previousRunId })` を実装（未完了・不在時は `FatalError`）
- [x] 7.6 `listRuns({ limit?, status?, userId? })` を route handler 用に export（step ではなく通常関数）

## 8. 進捗ストリーム step

- [x] 8.1 `workflows/manga-generation/steps/progress.ts` を作成
- [x] 8.2 `writeProgressEvent(event: ProgressEvent)` を `"use step"` で実装。`getWritable<ProgressEvent>({ namespace: "progress" })` に書き込み、`try/finally` で releaseLock
- [x] 8.3 `closeProgressStream()` step を実装（workflow 終了時に close）

## 9. LLM 呼び出し step

- [x] 9.1 `workflows/manga-generation/steps/generateYaml.ts` に `generateMangaYaml({ prompt, previousPage? })` を実装。`generateObject` + `MangaYamlSchema` + `getPrimaryModel()` を使用
- [x] 9.2 `workflows/manga-generation/steps/evaluateYaml.ts` に `evaluateMangaYaml({ yaml, previousPage? })` を実装。内部で `evaluateStructural` → 失敗時は early return、通過時のみ LLM で E2/E3/E4/E7 を `generateObject` で取得、結果を `EvaluationResult` に合成
- [x] 9.3 `workflows/manga-generation/steps/reviseYaml.ts` に `reviseMangaYaml({ yaml, critique })` を実装。critique の summary と issues を含むプロンプトで `generateObject` を呼ぶ
- [x] 9.4 各 step の入力・出力に対する型テスト（TypeScript コンパイル）が通ることを確認

## 10. ワークフロー関数

- [x] 10.1 `workflows/manga-generation/index.ts` に `mangaGenerationWorkflow({ prompt, previousRunId? })` を `"use workflow"` で実装
- [x] 10.2 冒頭で `registerRun` を呼ぶ
- [x] 10.3 `previousRunId` が指定されていれば `loadPreviousPage` を呼び、結果を後続に引き回す
- [x] 10.4 `generateMangaYaml` → `evaluateMangaYaml` ループを `MAX_ITER = parseInt(process.env.MANGA_MAX_REVISION_ITER ?? "2")` で実装（ループ内で `updateRunStatus` と `writeProgressEvent` を呼ぶ）
- [x] 10.5 ループ終了後 `writeResult` と `closeProgressStream` を呼ぶ
- [x] 10.6 全体を try-catch で囲み、例外時は `updateRunStatus({ status: "failed", errorMessage })` と progress の error イベント発行を行う

## 11. API ルート（Next.js Route Handlers）

- [x] 11.1 `app/api/manga-workflows/route.ts` に `POST` を実装。リクエスト body を Zod で検証、`start(mangaGenerationWorkflow, [input])` を呼び、`{ runId, eventsUrl, resultUrl }` を返す
- [x] 11.2 同ファイルに `GET` を実装。`listRuns` を呼び、`limit` / `status` / `userId` クエリを受け付ける
- [x] 11.3 `app/api/manga-workflows/[runId]/events/route.ts` に `GET` を実装。`getRun(runId).getReadable({ namespace: "progress", startIndex })` を SSE で返す。`startIndex < 0` は HTTP 400
- [x] 11.4 `app/api/manga-workflows/[runId]/result/route.ts` に `GET` を実装。DB と SDK 状態を照合して JSON で返す。runId 不在は HTTP 404

## 12. クライアントヘルパ

- [x] 12.1 `app/_lib/manga-workflow-client.ts`（または適切な場所）を作成
- [x] 12.2 `startMangaWorkflow(input)` を実装（`fetch("/api/manga-workflows", { method: "POST", body })`）
- [x] 12.3 `subscribeToMangaEvents(runId, onEvent, opts?)` を実装。EventSource を開き、受信した event の index を保持、切断時は `startIndex` 付きで再接続
- [x] 12.4 `fetchMangaResult(runId)` を実装
- [x] 12.5 React の `"use client"` コンポーネントから呼び出せるように export を整理

## 13. ローカル E2E 検証

- [ ] 13.1 `docker compose up -d` → `npm run dev` でサーバ起動
- [ ] 13.2 `curl -X POST --json '{"prompt":"..."}' http://localhost:3000/api/manga-workflows` で起動、`runId` が返ることを確認
- [ ] 13.3 `curl http://localhost:3000/api/manga-workflows/<runId>/events` で SSE イベントが phase → phase_completed → done の順に届くことを確認
- [ ] 13.4 `curl http://localhost:3000/api/manga-workflows/<runId>/result` で最終 YAML が返ることを確認
- [ ] 13.5 `npx workflow web` で実行トレースを可視化、各 step が期待通り実行されていることを確認
- [ ] 13.6 Postgres に接続し、`SELECT * FROM workflow_runs` で DB レコードが `status`、`iterations_used`、`result_yaml` まで正しく更新されていることを確認
- [ ] 13.7 `previousRunId` を指定した 2 回目起動で E2 が評価されていることを SSE イベントで確認

## 14. エラー系の検証

- [ ] 14.1 `BEDROCK_PRIMARY_MODEL_ID` を未設定にして起動 → `FatalError` で停止、`workflow_runs.status = "failed"` に更新されることを確認
- [ ] 14.2 Zod スキーマ違反を誘発するプロンプト（例: モデルに非 MangaYaml を返させる指示）で起動 → `FatalError` で停止を確認
- [ ] 14.3 構造チェック違反（未定義キャラ）を含む YAML をモックして evaluate → LLM が呼ばれずに `passed: false` で返ることを確認
- [ ] 14.4 上限到達シナリオ（`MANGA_MAX_REVISION_ITER=0` かつ初回評価 fail）で `status = "max_iter"` になることを確認

## 15. 仕上げ

- [x] 15.1 `package.json` の `scripts` に `"db:generate": "drizzle-kit generate"`, `"db:migrate": "drizzle-kit migrate"`, `"workflow:web": "workflow web"` を追加
- [x] 15.2 `README.md` または `docs/setup.md` に開発環境セットアップ手順（Docker 起動、env 設定、migration、dev 起動）を追記
- [x] 15.3 `openspec validate manga-generation-workflow` と `npm run lint` がパスすることを最終確認
