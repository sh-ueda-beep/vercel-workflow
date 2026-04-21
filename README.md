# Manga Generation Workflow

Vercel Workflow SDK + AI SDK (Bedrock) で実装した、漫画シナリオ YAML の **durable な多段生成パイプライン**のリファレンス実装。

プライマリモデルで YAML を下書きし、別モデルで 7 軸評価し、指摘を反映して改訂する 3 段ループを、クラッシュ・タイムアウト・再デプロイに耐えるバックグラウンドワークフローとして実行する。クライアントは起動時に `runId` を受け取り、別エンドポイントの SSE で進捗を購読する。

## Overview

```
┌──────────┐  POST /api/manga-workflows     ┌─────────────────────┐
│  Client  │ ─────────────────────────────▶ │  Next.js Route      │
│          │  { runId, eventsUrl, ... }     │  Handler (202)      │
└────┬─────┘ ◀──────────────────────────────└──────────┬──────────┘
     │                                                 │ start()
     │  GET /api/manga-workflows/[runId]/events        ▼
     │  (SSE, resumable via startIndex)    ┌───────────────────────┐
     └───────────────────────────────────▶ │  mangaGenerationWF    │
                                           │   ├─ generateYaml     │  ┌──────────┐
                                           │   ├─ evaluateYaml ───▶│─▶│ Bedrock  │
                                           │   └─ reviseYaml       │  └──────────┘
                                           └───────────┬───────────┘
                                                       │ writeResult
                                                       ▼
                                                 ┌───────────┐
                                                 │  Postgres │
                                                 │ (Drizzle) │
                                                 └───────────┘
```

- **起動 API** は即座に `runId` を返し、クライアントの他操作をブロックしない
- **進捗購読** は resumable SSE（`startIndex` で再接続可能）
- **メタデータ永続化** は Postgres + Drizzle ORM（run 一覧・過去結果の参照）
- **評価は 7 軸**（E1〜E7）: 構造 3 軸はコード、美学 4 軸は LLM

詳しい設計判断は [`openspec/changes/manga-generation-workflow/design.md`](./openspec/changes/manga-generation-workflow/design.md) を参照。

## 技術スタック

| 領域 | 採用 |
|---|---|
| Web フレームワーク | Next.js 16.2.4 / React 19.2.4 |
| ワークフロー基盤 | Workflow SDK 4.2.4 (`withWorkflow` で `next.config.ts` をラップ) |
| LLM | AI SDK 6 + `@ai-sdk/amazon-bedrock`（Bedrock の Claude Sonnet 4.5 / Haiku 4.5） |
| DB | PostgreSQL 16 + Drizzle ORM 0.45 + postgres-js |
| バリデーション | Zod 4 |
| UI | Tailwind CSS 4 |

> ⚠️ Next.js 16 は従来版と API・規約に差があります。実装時は `node_modules/next/dist/docs/` のバージョン同梱ドキュメントを参照してください（`AGENTS.md` 参照）。

## ディレクトリ構成

```
.
├── app/
│   ├── page.tsx                    # MangaWorkflowStudio を描画
│   ├── _components/                # Client コンポーネント
│   ├── _lib/                       # ワークフロークライアントヘルパ
│   └── api/manga-workflows/        # 起動 / 一覧 / events / result ルート
├── workflows/
│   └── manga-generation/
│       ├── index.ts                # mangaGenerationWorkflow（"use workflow"）
│       ├── schema.ts               # MangaYaml / EvaluationResult の Zod
│       ├── models.ts               # Bedrock provider
│       ├── evaluators/             # 構造チェック（E1/E5/E6）
│       └── steps/                  # "use step" 関数群（LLM / DB / progress）
├── db/
│   ├── schema.ts                   # workflow_runs テーブル定義
│   ├── client.ts                   # postgres-js + Drizzle
│   ├── queries.ts                  # listRuns 等の読み取り
│   └── migrations/                 # drizzle-kit 生成 SQL
├── openspec/
│   ├── changes/manga-generation-workflow/   # proposal / design / tasks / specs
│   └── specs/                      # archive された spec（今は空）
├── docker-compose.yml              # ローカル Postgres 16
└── drizzle.config.ts
```

## セットアップ

### 前提

- Node.js 20 以上
- Docker（ローカル Postgres 用）
- AWS 認証情報（Bedrock へのアクセス権。リージョンは `AWS_REGION` で指定、既定は `us-east-1`）

### 手順

```bash
# 1. 依存インストール
npm install

# 2. ローカル Postgres 起動
docker compose up -d

# 3. .env.local を作成（.env.example を参照）
cp .env.example .env.local
#    → AWS 認証情報と BEDROCK_* モデル ID を埋める

# 4. DB マイグレーション適用
npm run db:migrate

# 5. 開発サーバ起動
npm run dev
#    → http://localhost:3000

# （任意）ワークフロー実行トレースの可視化
npm run workflow:web
```

## スクリプト

| コマンド | 説明 |
|---|---|
| `npm run dev` | Next.js 開発サーバ |
| `npm run build` | プロダクションビルド |
| `npm run lint` | ESLint |
| `npm run db:generate` | Drizzle schema 変更から migration SQL を生成 |
| `npm run db:migrate` | 生成された migration を DB に適用 |
| `npm run workflow:web` | ワークフローの実行トレースダッシュボード |

## 環境変数

`.env.example` を `.env.local` にコピーして設定。

| 変数 | 用途 | 既定値 |
|---|---|---|
| `AWS_REGION` | Bedrock のリージョン | `us-east-1` |
| `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` | Bedrock 認証 | （必須） |
| `BEDROCK_PRIMARY_MODEL_ID` | YAML 生成/改訂用モデル | Claude Sonnet 4.5 |
| `BEDROCK_EVALUATOR_MODEL_ID` | 評価モデル | Claude Haiku 4.5 |
| `DATABASE_URL` | Postgres 接続文字列 | `postgres://app:app@localhost:5432/manga_workflow` |
| `MANGA_MAX_REVISION_ITER` | 改訂ループ上限 | `2` |

## API リファレンス

| Method | Path | 役割 |
|---|---|---|
| `POST` | `/api/manga-workflows` | ワークフロー起動。`{ runId, eventsUrl, resultUrl }` を 202 で返す |
| `GET` | `/api/manga-workflows?limit=&status=&userId=` | run 一覧 |
| `GET` | `/api/manga-workflows/[runId]/events?startIndex=N` | 進捗イベントの SSE ストリーム（resumable） |
| `GET` | `/api/manga-workflows/[runId]/result` | 最終 YAML とメタデータ |

### 動作確認

```bash
# 起動
curl -X POST --json '{"prompt":"外縁地区を歩く3人の異様な光景のページを作って"}' \
  http://localhost:3000/api/manga-workflows
# => { "runId": "...", "eventsUrl": "...", "resultUrl": "..." }

# 進捗購読（SSE）
curl http://localhost:3000/api/manga-workflows/<runId>/events

# 最終 YAML
curl http://localhost:3000/api/manga-workflows/<runId>/result
```

## 仕様と設計ドキュメント

- **提案書**: [`openspec/changes/manga-generation-workflow/proposal.md`](./openspec/changes/manga-generation-workflow/proposal.md) — なぜ作るか / 提供される capability
- **設計判断**: [`openspec/changes/manga-generation-workflow/design.md`](./openspec/changes/manga-generation-workflow/design.md) — D1〜D12 の意思決定、リスク、トレードオフ
- **タスク**: [`openspec/changes/manga-generation-workflow/tasks.md`](./openspec/changes/manga-generation-workflow/tasks.md) — 実装チェックリスト

OpenSpec CLI でのバリデーション:

```bash
npx openspec validate manga-generation-workflow
```

## 注意事項

- **Next.js 16 の breaking changes**: API・ファイル規約が従来版と異なります。実装前に `node_modules/next/dist/docs/` を必ず参照してください。
- **Workflow SDK の制約**: `"use workflow"` 関数は決定的である必要があり、`Date` / `Math.random` は SDK が fixed 化します。進捗イベント用に実時刻が欲しい、または `process.env` を読みたい場合は step 内で行ってください（例: `workflows/manga-generation/index.ts` の `nowIso()` / `getMaxIter()`）。
- **テストはまだ未実装**: E2E 検証手順は `openspec/changes/manga-generation-workflow/tasks.md` のセクション 13-14 に記載。
