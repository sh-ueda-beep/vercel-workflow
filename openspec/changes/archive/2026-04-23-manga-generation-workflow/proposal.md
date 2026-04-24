## Why

漫画生成は「下書きの YAML を作る」「別モデルで批評・評価する」「指摘を反映して改訂する」という多段ステップから成り、各ステップのモデル呼び出しは秒〜分オーダーでレイテンシが大きい。これを同期リクエストで実行するとクライアント UI が長時間ブロックされ、ユーザーの本来の編集操作が止まってしまう。Vercel Workflow でバックグラウンド化し、クライアントからは進捗を観測できる形に分離することで、体験を損なわずに多段 LLM パイプラインを運用できるようにする。

## What Changes

- Vercel Workflow SDK をプロジェクトに導入し、漫画生成パイプラインの durable な実行基盤を整備する
- プライマリモデルで漫画シナリオの YAML を生成するワークフローステップを追加する
- 別モデル（エバリュエータ）で生成 YAML を評価し、構造化された指摘（diff / コメント）を返すステップを追加する
- 評価結果を YAML に反映してリバイズ版を出力するステップを追加する
- モデル呼び出しはすべて AI SDK (`ai` + `@ai-sdk/amazon-bedrock`) の Bedrock プロバイダー経由に統一する
- クライアントが workflow run の進捗・中間成果物・最終結果を非ブロッキングで観測できる購読チャネル（SSE もしくは Workflow の読み取り API）を公開する
- ワークフロー起動は即座に `runId` を返し、クライアントの他の操作をブロックしない
- `runId` と run メタデータ（入力プロンプト、ステータス、最終 YAML、タイムスタンプ）を Postgres に永続化し、クライアントから過去 run の一覧・参照を可能にする。ローカル開発は Docker Compose で Postgres インスタンスを起動し、ORM は Drizzle を採用する

## Capabilities

### New Capabilities

- `manga-yaml-generation`: プライマリモデルで漫画シナリオを表す YAML を生成する。入力プロンプト仕様、YAML スキーマ、失敗時のリトライ方針を定義する
- `multi-model-evaluation`: 生成済み YAML を別モデルに渡して構造化された評価（スコア・指摘事項）を得る。評価結果の形式と合格基準を定義する
- `revision-reflection`: 評価結果を元に YAML を改訂する。反映ポリシー（全面書き換え / パッチ適用）、イテレーション上限、収束条件を定義する
- `background-workflow-execution`: Vercel Workflow を用いた durable なバックグラウンド実行を提供する。runId 発行、ステップ境界、再試行・冪等性、タイムアウトを定義する
- `workflow-observability`: クライアントから runId 経由で進捗・中間成果物・最終結果を観測する。購読インターフェース、イベント種別、認可境界を定義する
- `bedrock-ai-sdk-integration`: AI SDK の Bedrock プロバイダー設定を提供する。リージョン・認証情報・モデル選択・環境変数を定義する
- `workflow-run-registry`: run メタデータの永続化層。Postgres + Drizzle ORM で `workflow_runs` テーブルを定義し、作成・状態更新・一覧取得の契約を定める。ローカルは Docker Compose で Postgres を起動

### Modified Capabilities

（該当なし — 既存 spec なし）

## Impact

- **依存関係**: `workflow`（Vercel Workflow SDK、導入済み）、`ai`、`@ai-sdk/amazon-bedrock`、`zod`、`drizzle-orm`、`drizzle-kit`、`postgres`（`postgres-js` ドライバ）を追加。AWS 認証情報（Bedrock 用）と `DATABASE_URL` 環境変数が必須になる
- **コード**: `workflows/` 配下にワークフロー定義、`app/api/manga-workflows/` に起動・購読・結果取得 API、`db/` に schema と接続設定を新設。ワークフロー実行用のクライアント側 hook / コンポーネントを追加
- **設定**: `next.config.ts` の `withWorkflow()` ラップ、`docker-compose.yml` に Postgres サービス、`drizzle.config.ts` で migration 設定
- **運用**: Bedrock の対象リージョン・モデル ID・クォータを決める必要あり。ワークフロー実行のコスト（多段 LLM 呼び出し）と Postgres の運用（本番は Vercel Postgres / Neon / Supabase を想定）を見込む
- **互換性**: 既存機能なし。破壊的変更なし
