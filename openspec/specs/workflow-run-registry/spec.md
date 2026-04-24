# workflow-run-registry Specification

## Purpose
TBD - created by archiving change manga-generation-workflow. Update Purpose after archive.
## Requirements
### Requirement: `workflow_runs` テーブルの定義

システムは Postgres に以下のスキーマで `workflow_runs` テーブルを SHALL 作成する:

| カラム            | 型                        | 制約                                            |
|-------------------|---------------------------|-------------------------------------------------|
| `id`              | text                      | PRIMARY KEY（Workflow SDK の runId を使用）     |
| `user_id`         | text                      | NULLABLE（認可導入後に NOT NULL 化）            |
| `prompt`          | text                      | NOT NULL                                        |
| `previous_run_id` | text                      | NULLABLE、`workflow_runs(id)` への自己参照 FK   |
| `status`          | text                      | NOT NULL、enum: `pending` / `running` / `succeeded` / `failed` / `converged` / `max_iter`、DEFAULT `pending` |
| `iterations_used` | integer                   | NOT NULL、DEFAULT 0                             |
| `last_event_index`| integer                   | NOT NULL、DEFAULT 0                             |
| `result_yaml`     | text                      | NULLABLE（成功時に書き込む）                    |
| `error_message`   | text                      | NULLABLE                                        |
| `created_at`      | timestamptz               | NOT NULL、DEFAULT now()                         |
| `updated_at`      | timestamptz               | NOT NULL、DEFAULT now()                         |

定義は `db/schema.ts` に Drizzle ORM の `pgTable()` で記述し、`drizzle-kit generate` でマイグレーション SQL を生成する。

#### Scenario: マイグレーションの適用
- **WHEN** `npx drizzle-kit migrate` が実行される
- **THEN** `workflow_runs` テーブルが上記スキーマで作成される

#### Scenario: status enum の拒否
- **WHEN** `status = "completed"` のような未定義値で INSERT が試行される
- **THEN** Drizzle の型チェックでコンパイルエラーもしくは実行時エラーとなる

### Requirement: DB クライアント `db/client.ts`

システムは `db/client.ts` で `postgres-js` ドライバと Drizzle クライアントを SHALL 初期化する:

```ts
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import * as schema from "./schema";

const client = postgres(process.env.DATABASE_URL!);
export const db = drizzle(client, { schema });
```

`DATABASE_URL` 未設定時は起動時に明示的エラーで失敗する。

#### Scenario: DATABASE_URL 未設定
- **WHEN** `DATABASE_URL` が未設定で `db` が参照される
- **THEN** `postgres-js` が例外を投げ、アプリケーション起動に失敗する

### Requirement: run 登録 step `registerRun`

システムは `workflows/manga-generation/steps/registry.ts` に `registerRun(input)` を `"use step"` 付きで SHALL 実装する:

- 入力: `{ runId: string, prompt: string, previousRunId?: string, userId?: string }`
- 処理: `workflow_runs` に `status = "running"` で INSERT。id は渡された `runId`（Workflow SDK の `getRunId()` から取得）を使用。
- 冪等性: 同じ `runId` で 2 回呼ばれたら `ON CONFLICT (id) DO NOTHING`（retry でも副作用が累積しない）。

#### Scenario: 初回登録
- **WHEN** `registerRun({ runId: "r1", prompt: "..." })` が呼ばれる
- **THEN** `workflow_runs` に新規行が `status = "running"` で INSERT される

#### Scenario: retry での重複呼び出し
- **WHEN** `registerRun` が同じ `runId` で 2 回呼ばれる
- **THEN** 2 回目は no-op（ON CONFLICT DO NOTHING により重複 INSERT を避ける）

### Requirement: ステータス更新 step `updateRunStatus`

システムは `updateRunStatus(input)` を `"use step"` 付きで SHALL 実装する:

- 入力: `{ runId: string, status: Status, iterationsUsed?: number, errorMessage?: string }`
- 処理: `UPDATE workflow_runs SET status = ..., iterations_used = COALESCE(..., iterations_used), error_message = ..., updated_at = now() WHERE id = runId`
- 冪等性: 同じパラメータで複数回呼ばれても結果は同じ。

#### Scenario: 正常なステータス更新
- **WHEN** `updateRunStatus({ runId: "r1", status: "converged", iterationsUsed: 1 })` が呼ばれる
- **THEN** 該当行の `status`、`iterations_used`、`updated_at` が更新される

#### Scenario: 存在しない runId
- **WHEN** 存在しない `runId` が渡される
- **THEN** UPDATE 対象が 0 行となり、step は throw する（`FatalError` でワークフローを失敗させる）

### Requirement: 結果書き込み step `writeResult`

システムは `writeResult(input)` を `"use step"` 付きで SHALL 実装する:

- 入力: `{ runId: string, yaml: string, status: "converged" | "max_iter" }`
- 処理: `UPDATE workflow_runs SET result_yaml = yaml, status = ..., updated_at = now() WHERE id = runId`

#### Scenario: 最終 YAML の保存
- **WHEN** ワークフロー終了時に `writeResult` が呼ばれる
- **THEN** `result_yaml` にシリアライズされた YAML 文字列が保存される

### Requirement: 前ページ取得 step `loadPreviousPage`

システムは `loadPreviousPage(previousRunId)` を `"use step"` 付きで SHALL 実装する:

- 入力: `{ previousRunId: string }`
- 処理: `SELECT result_yaml FROM workflow_runs WHERE id = previousRunId`。見つからない場合は `FatalError("previous run not found")`、`status` が `"converged" | "max_iter"` 以外の場合は `FatalError("previous run not completed")`。
- 出力: パース済み `MangaYaml`。

#### Scenario: 有効な previousRunId
- **WHEN** `loadPreviousPage({ previousRunId: "r0" })` が呼ばれ、`r0` が converged で `result_yaml` を持つ
- **THEN** YAML パース結果が返る

#### Scenario: 未完了の previousRunId
- **WHEN** `r0` の `status = "running"` の状態で `loadPreviousPage` が呼ばれる
- **THEN** `FatalError("previous run not completed")` が投げられる

### Requirement: 一覧取得関数 `listRuns`

システムは `db/` もしくは route handler で利用する `listRuns(options)` を SHALL 提供する:

- 入力: `{ limit?: number, status?: Status, userId?: string }`
- 処理: `SELECT * FROM workflow_runs WHERE [...] ORDER BY created_at DESC LIMIT limit`
- 出力: `WorkflowRun[]`

`limit` 既定 20、最大 100。これは step ではなく route handler 経由の直接呼び出しで使う（`D9` の読み取り責務分離に従う）。

#### Scenario: 既定取得
- **WHEN** `listRuns({})` が呼ばれる
- **THEN** 最新 20 件が `createdAt DESC` で返る

#### Scenario: limit の上限
- **WHEN** `listRuns({ limit: 500 })` が呼ばれる
- **THEN** 100 件にクランプされる

### Requirement: ローカル開発用 Docker Compose

システムは `docker-compose.yml` に以下のサービスを SHALL 定義する:

```yaml
services:
  postgres:
    image: postgres:16-alpine
    ports: ["5432:5432"]
    environment:
      POSTGRES_DB: manga_workflow
      POSTGRES_USER: app
      POSTGRES_PASSWORD: app
    volumes:
      - manga_pgdata:/var/lib/postgresql/data
volumes:
  manga_pgdata:
```

`DATABASE_URL=postgres://app:app@localhost:5432/manga_workflow` を `.env.local` に設定する。

#### Scenario: ローカル起動
- **WHEN** `docker compose up -d` を実行する
- **THEN** Postgres 16 コンテナが起動し、5432 ポートで接続可能になる

#### Scenario: データ永続化
- **WHEN** コンテナを停止・再起動する
- **THEN** `manga_pgdata` volume に保存されたデータが保持される

