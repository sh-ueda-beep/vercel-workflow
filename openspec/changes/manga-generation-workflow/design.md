## Context

- **現状**: `workflow@^4.2.4` / `next@16.2.4` / `react@19.2.4` が `package.json` に入っている。ワークフロー定義・ステップ・API ルート・クライアント購読は未実装。`openspec/specs/` は空。
- **proposal の要点**: 漫画生成 YAML → 別モデル評価 → 改訂、の多段パイプラインを Vercel Workflow SDK で durable に実装し、クライアントは非ブロッキングで進捗観測。モデル呼び出しは AI SDK の Bedrock プロバイダー経由。
- **制約**:
  - Workflow SDK は `"use workflow"`（sandboxed, deterministic）／`"use step"`（full Node ランタイム）の 2 種類の関数で構成される。
  - Workflow 関数は決定的でなければならず、ストリームや副作用は step 内で行う（`foundations/workflows-and-steps`, `foundations/streaming` 参照）。
  - Next.js 16.1+ では `workflow@4.2.0+` が必須（本プロジェクトは満たす）。
  - `node_modules/next/dist/docs/` に Next.js 16 のガイドがあり、コーディング時はそれを参照する（`AGENTS.md` 指示）。
- **ステークホルダー**: 漫画制作アプリのエンドユーザー（クライアント UI で編集中の作者）、LLM プロバイダー（Bedrock）、Vercel（デプロイ先 / Workflow SDK ホスト）。

## Goals / Non-Goals

**Goals:**
- 漫画生成パイプラインを Vercel Workflow で durable に実装し、クラッシュ・タイムアウト・再デプロイに耐える。
- クライアントはワークフロー起動時に即座に `runId` を受け取り、ブロックされずに本来の編集作業を継続できる。
- クライアントは `runId` 経由でいつでも進捗・中間成果物・最終 YAML を購読／再接続できる（resumable stream）。
- モデル呼び出しの retry・observability が SDK 標準の仕組みで得られる（`npx workflow web` / `npx workflow inspect runs`）。
- プライマリモデルとエバリュエータモデルを独立に切替可能（異なる観点を得るため Bedrock 上で別モデルを選択）。
- 改訂ループは収束条件か上限到達で必ず終了する。

**Non-Goals:**
- チャット UI や人手承認フロー（human-in-the-loop）は本チェンジでは扱わない。
- 生成 YAML の永続ストア（DB への保存、履歴一覧）は対象外。別チェンジで扱う。
- 画像生成（コマ割り PNG など YAML 以降の工程）は対象外。YAML 出力までで止める。
- Bedrock 以外の provider 対応（Gateway 経由の他プロバイダーなど）は対象外。
- 課金・レート制限の精緻な設計は対象外（既定の Bedrock クォータ内で動作させる）。

## Decisions

### D1. ワークフロー起動は `start()` で非同期、レスポンスは `runId` のみ

- **選択**: `POST /api/manga-workflows` で `start(mangaGenerationWorkflow, [prompt])` を呼び、即座に `{ runId }` を返す。レスポンスにストリームは含めない。
- **根拠**: proposal の要件「クライアントの本来の操作を止めない」を厳守するには、起動レスポンスで stream を張らず、別エンドポイントに購読を分離するのが最もシンプル。`useChat` 的な同期ストリーム返却（`docs/ai/index.mdx` の例）は、接続が切れるとクライアント側の編集操作が止まる可能性があり、バックグラウンド実行の要件と相性が悪い。
- **代替案**:
  - (a) `run.readable` をそのまま返す（AI agent ガイドの例）→ 起動レスポンスとストリーム購読が同一リクエストに結合し、切断時の再接続が resumable stream でしか復旧できず、UX が複雑。
  - (b) Server Actions で起動 → `runId` の取り回しは可能だが、Next.js 16 の Route Handler のほうがクライアント ↔ サーバーの契約が明示的でテストしやすい。
- **採用理由**: Route Handler + `runId` 返却 → 別エンドポイントで購読、の分離が、非ブロッキング要件とテスタビリティの両立に最良。

### D2. 進捗観測は namespaced stream + `getReadable({ startIndex })` による再接続

- **選択**: ワークフロー内で `getWritable<ProgressEvent>({ namespace: "progress" })` を step 経由で書き込み、`GET /api/manga-workflows/[runId]/events?startIndex=N` で `getRun(runId).getReadable({ namespace: "progress", startIndex })` を返す（SSE もしくは `text/event-stream` 互換レスポンス）。
- **根拠**:
  - Workflow SDK の stream は Vercel 上では Redis backed で durable、ローカルでは FS backed（`foundations/streaming` の Callout）。workflow の suspend/resume を跨いでも保持される。
  - `startIndex` によりクライアントが「最後に受信した index」を送ることで取りこぼしなく再接続できる。ネットワーク切断やタブ再読み込みに強い。
  - namespace を分けることで、将来的に「YAML draft」「evaluation result」「revision diff」を独立チャネルにできる（本チェンジでは `progress` と `yaml-output` の 2 本を定義）。
- **代替案**:
  - (a) polling（`getRun(runId).status` を定期取得）→ サーバ負荷・遅延ともに不利。
  - (b) 単一の default writable に全イベントを流す → 型分岐がクライアント側で煩雑。
- **採用理由**: namespaced + resumable stream は Workflow SDK の強みを最大限活かし、クライアント実装も単純化できる。

### D3. パイプラインは 3 ステップ + 改訂ループ、最大反復 2 回（合計 3 回の YAML 生成）

- **選択**: ワークフロー擬似コード
  ```
  use workflow:
    let yaml = await generateMangaYaml(prompt)         // step: primary model
    for i in 0..MAX_ITER:
      let critique = await evaluateYaml(yaml)          // step: evaluator model
      if critique.passed: break
      yaml = await reviseYaml(yaml, critique)          // step: primary model
    return yaml
  ```
  `MAX_ITER = 2`（初期生成＋改訂 2 回 = 最大 3 回のプライマリモデル呼び出し、評価は 2〜3 回）。
- **根拠**:
  - 無限ループは LLM コストと実行時間の両面で危険。上限必須。
  - `MAX_ITER = 2` は「1 回目の改訂で収束しない場合、2 回目で救済する」合理的なライン。実測で調整可能にするため、`MAX_ITER` は環境変数 `MANGA_MAX_REVISION_ITER` でオーバーライド可能にする。
  - 評価モデルは `critique.passed: boolean` と `issues: Issue[]` を含む構造化 JSON を返す（Zod で検証）。JSON スキーマ違反は `FatalError` で即失敗（retry しない）。
  - 改訂ステップはプライマリモデルに「元 YAML ＋ critique」を渡す形式（丸ごと書き換え）。patch 生成は LLM に対して難度が高くエラー率が上がるため採用しない。
- **代替案**:
  - (a) 無制限ループ＋コスト上限監視 → 実装複雑、失敗時の挙動が不明瞭。
  - (b) 1 回限りの評価で終了（ループなし）→ 評価を通しても反映できないので proposal の「修正内容を反映する」を満たせない。
  - (c) LLM に patch を生成させる → 部分更新の diff 生成はモデル誤差が大きい。全面書き換えのほうが堅牢。
- **採用理由**: 収束可能性と上限保証のバランス。実装もシンプル。

### D4. モデル呼び出しは `DurableAgent` ＋ `@ai-sdk/amazon-bedrock`（AI SDK provider）

- **選択**: 各 step 内で AI SDK の `generateText` / `generateObject` を `@ai-sdk/amazon-bedrock` provider で呼ぶ。`DurableAgent` は tool-call ループを持たせたい場合のみ採用（本チェンジは単純な text-in/text-out のため不要、将来的に拡張したくなったら `DurableAgent` へ移行）。
- **根拠**:
  - プライマリ・エバリュエータとも「プロンプト → 構造化 JSON」の一往復で足りるため、エージェントループは不要。`generateObject`（AI SDK）＋ Zod スキーマの組み合わせでバリデーションまでやる。
  - Bedrock は proposal 明示。`@ai-sdk/amazon-bedrock` は公式 provider で、AI SDK の `LanguageModel` インタフェースに準拠するため差し替え容易。
  - モデル ID は環境変数（`BEDROCK_PRIMARY_MODEL_ID`, `BEDROCK_EVALUATOR_MODEL_ID`）で切替。
  - AWS 認証情報は `@ai-sdk/amazon-bedrock` の規約どおり `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`（もしくは IAM ロール）を使用。
- **代替案**:
  - (a) `DurableAgent` + `"bedrock/..."` の Gateway 文字列 → Vercel Gateway 経由になり Bedrock 直接ではなくなる（proposal の指定に反する）。
  - (b) Bedrock SDK 直呼び（AI SDK を使わない） → AI SDK のストリーミング / スキーマ検証 / provider 抽象の恩恵を失う。将来的な provider 切替コストも高い。
- **採用理由**: AI SDK の provider 抽象＋構造化出力が本用途にフィットし、proposal の要件も満たす。

### D5. プロジェクト構成（`workflows/` ディレクトリ直下に定義、steps は分割）

- **選択**:
  ```
  workflows/
    manga-generation/
      index.ts              # workflow 関数 (use workflow)
      steps/
        generateYaml.ts     # step: プライマリモデルで YAML 生成
        evaluateYaml.ts     # step: エバリュエータモデルで評価
        reviseYaml.ts       # step: プライマリモデルで改訂
        progress.ts         # step: 進捗イベント書き込み
        registry.ts         # step: workflow_runs テーブルへの読み書き
      schema.ts             # Zod schema: MangaYaml, Critique
      models.ts             # Bedrock provider / モデル選択ユーティリティ
  db/
    client.ts               # postgres-js 接続 + drizzle インスタンス
    schema.ts               # drizzle schema: workflow_runs
    migrations/             # drizzle-kit が生成する SQL
  app/
    api/
      manga-workflows/
        route.ts            # POST: start() で起動 / GET: 一覧
        [runId]/
          events/
            route.ts        # GET: progress stream を SSE で返す
          result/
            route.ts        # GET: 完了時の最終 YAML を取得
  docker-compose.yml        # ローカル Postgres
  drizzle.config.ts         # drizzle-kit 設定
  ```
- **根拠**: `foundations/workflows-and-steps` 推奨のディレクトリ構成。workflow 定義と step 実装を別ファイルに分けることでバンドラー起因のバグを回避（ドキュメント明記）。`db/` をトップレベルに置くのは、workflow / route / 将来の他機能すべてから共有されるため。
- **代替案**: すべて `app/workflows/` 配下に置く → `app/` は Next.js のルーティング規約に縛られ、ワークフロー定義ファイルが誤ってルーティング解釈されるリスク。`workflows/` トップレベル配置が安全。

### D6. `next.config.ts` を `withWorkflow()` でラップする

- **選択**: `import { withWorkflow } from "workflow/next"; export default withWorkflow(nextConfig);`
- **根拠**: `"use workflow"` / `"use step"` 指令を有効化するために必須（`getting-started/next` に明記）。proxy handler（旧 middleware）を追加する場合は `/.well-known/workflow/*` を除外する必要あり（本チェンジでは proxy は導入しない）。

### D7. エラーと retry 戦略

- **選択**:
  - モデル呼び出しの一過性エラー（レート制限・ネットワーク・Bedrock 5xx）→ step のデフォルト retry（最大 3 回）に任せる。
  - Zod スキーマ違反（モデルが無効な JSON を返した）→ `FatalError` で即失敗し、ワークフロー全体をエラー終了させる。
  - 改訂上限到達 → エラーではなく「最後の YAML」を結果として返し、メタデータに `convergedAt: null, iterationsUsed: MAX_ITER` を含める。
- **根拠**: `foundations/errors-and-retries` の標準パターン。スキーマ違反を retry しても同じ結果になりやすいため `FatalError` が適切。

### D8. 起動 API は既存セッションを「即時解放」する。ストリームは別エンドポイント

- **選択**: D1 に加えて、起動レスポンスは JSON `{ runId, eventsUrl, resultUrl }` とし、クライアントは `eventsUrl` を開いた新規 EventSource で subscribe する。
- **根拠**: クライアントが複数タブや複数ワークフローを並列で走らせる可能性に備え、URL のハンドルを明示的に返す。

### D9. run メタデータの永続化は Postgres + Drizzle ORM（ローカルは Docker Compose）

- **選択**:
  - **DB**: Postgres 16（ローカルは `docker-compose.yml` で `postgres:16-alpine` を起動、ポート 5432）。
  - **ドライバ**: `postgres`（postgres-js。Edge / Node 両対応で Drizzle 推奨の軽量ドライバ）。
  - **ORM**: Drizzle ORM + drizzle-kit（migration 生成・適用）。
  - **テーブル**（初期スキーマ）:
    ```ts
    export const workflowRuns = pgTable("workflow_runs", {
      id: text("id").primaryKey(),                // = runId（Workflow SDK の run ID をそのまま使用）
      userId: text("user_id"),                    // 認可未導入のうちは nullable、導入後に NOT NULL 化
      prompt: text("prompt").notNull(),           // 入力プロンプト
      previousRunId: text("previous_run_id")
        .references((): AnyPgColumn => workflowRuns.id), // 前ページとなる run への自己参照（D12 の E2 評価で使用）
      status: text("status", {
        enum: ["pending", "running", "succeeded", "failed", "converged", "max_iter"],
      }).notNull().default("pending"),
      iterationsUsed: integer("iterations_used").notNull().default(0),
      lastEventIndex: integer("last_event_index").notNull().default(0),
      resultYaml: text("result_yaml"),            // 最終 YAML（成功時のみ）
      errorMessage: text("error_message"),
      createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
      updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    });
    ```
  - **書き込み責務**: `workflows/manga-generation/steps/registry.ts` に `insertRun` / `updateRunStatus` / `writeResult` の step 関数を置き、ワークフロー境界で呼ぶ。`"use step"` なので retry 込みで durable。
  - **読み取り責務**: `app/api/manga-workflows/` 系のルートハンドラで直接 Drizzle クライアントを使う（step を挟む必要なし）。
- **根拠**:
  - Vercel ecosystem と整合（本番は Vercel Postgres / Neon / Supabase にそのまま移行可能、全て postgres-js + Drizzle で動く）。
  - Drizzle はスキーマ定義がそのまま TypeScript 型になり、schema → migration → query の 3 箇所で型が一貫するため、`workflow_runs` の契約違反をコンパイル時に検出できる。
  - Docker Compose にすることで `docker compose up -d` 一発でローカル環境が立ち上がり、セットアップ手順が最小化される。
- **代替案**:
  - (a) Redis（KV） → `runId → metadata` の単純 lookup は快適だが、「user ごとの run 一覧」を sorted set で自前維持する必要があり、フィルタ・ソートの柔軟性が落ちる。
  - (b) SQLite (`better-sqlite3`) → Docker 不要で最軽量だが本番パリティが低く、Vercel デプロイ時に再設計が必要。
  - (c) DB なし（URL + localStorage） → サーバ側認可や一覧表示ができず、open question #4 が解けない。
- **採用理由**: 型安全・本番パリティ・ローカル起動容易さの 3 軸バランス。

### D11. MangaYaml スキーマは `memo.md` の 3 サンプルを出典とする

- **選択**: `memo.md` 配下に置かれた既存の 3 つの `comic_page` サンプル（外縁地区シーン / 城壁到達シーン / 食堂モノローグシーン）を MangaYaml の型・語彙の出典とする。骨格は:
  ```
  comic_page
  ├─ メタ: language, style, writing-mode, color_mode, aspect_ratio, note, consistency, instructions
  ├─ character_infos: [{ name, base_prompt }]
  └─ page_structure: Row[]
     └─ Row (row, height_ratio, layout_type, panels)
        └─ Panel (number, page_position, description, camera_angle, perspective_intensity,
                  depth_layers{foreground, midground, background}, background, characters[],
                  effects[], lens_and_lighting?, frame, scale?, lines?)
           └─ PanelCharacter (name, panel_position, shot, emotion, facing, pose, camera_proximity, lines?)
              └─ Line (text, char_text_position, type, balloon_shape)
  ```
- **フィールド分類**:
  - **enum 化するフィールド** (Zod で `z.enum([...])` に固定):
    - `Line.type`: `"speech" | "thought" | "monologue"`
    - `Line.balloon_shape`: `"丸" | "雲" | "枠なし"`（他形状が必要になれば拡張）
    - `color_mode`, `writing-mode`（現時点で `"vertical-rl"` 固定だが将来拡張に備え enum）
  - **自由記述フィールド** (string として扱い、値の妥当性は LLM 評価に委ねる):
    - `description`, `camera_angle`, `perspective_intensity`, `background`, `lens_and_lighting`, `depth_layers.*`, `pose`, `facing`, `emotion`, `shot`, `panel_position`, `page_position`, `layout_type`, `frame`, `instructions`
  - **制約付き数値**: `height_ratio` は `"NN%"` フォーマットの string（Row 内の合計が 100% 近傍であることを structural check）。`scale` は optional number (≥ 0.5, ≤ 2)。
  - **参照整合**: `PanelCharacter.name` は同じ `comic_page.character_infos[].name` のいずれかに一致しなければならない（構造 check）。
- **根拠**: サンプルを唯一のソースオブトゥルースとすることで、spec と実装がサンプルから逸脱しないことを保証。過度に狭い enum 化は artistic freedom を奪うので最低限に留める。
- **specs への引き渡し**: `manga-yaml-generation` spec でフィールドごとの要件（必須/任意、型、制約）を詳細化する。本 design は構造の骨格と enum 方針だけ決める。

### D12. 評価は「構造チェック（コード）」→「美学評価（LLM）」の 2 段構成、7 軸

- **選択**: `evaluateYaml` step を内部で 2 フェーズに分ける:
  1. **構造チェック（コード）**: Zod + 追加バリデータで以下を検証。いずれかが失敗すれば `passed: false` と issues を返し、LLM 呼び出しをスキップ（コスト節約）。
     - **E1 読み順整合性**: `writing-mode: vertical-rl` 前提で、Row の順（上→下）、Panel の `number` 昇順が右→左の配置と矛盾しないか、`char_text_position` が `top-right` / `bottom-right` など読み順上流の位置に偏っているか。
     - **E5 キャラ整合性**: すべての `panels[].characters[].name` および `panels[].characters[].lines[]`（と panel 直下 `lines[]`）に登場する name が `character_infos[]` に定義されているか。`consistency` に明記されたルールの機械的違反がないか。
     - **E6 セリフ種別と吹き出し形状の対応**: `type` と `balloon_shape` のペアが慣行に沿うか（`thought` → `"雲"` または `"枠なし"`、`speech` → `"丸"`、`monologue` → `"枠なし"` を既定とし、逸脱は警告）。`instructions` 本文中の禁則文（例「丸吹き出し（speech）は使わない」）を簡易正規表現で検出し、本文で禁則に違反していないか。
  2. **美学評価（LLM）**: 構造チェック通過後、エバリュエータモデル（`BEDROCK_EVALUATOR_MODEL_ID`）に以下の 4 軸で 1〜5 点のスコアと `issues: string[]` を求める。すべて ≥ 3 で `passed: true`。
     - **E2 前ページ連続性**: `previousPage` が渡された場合のみ評価。background・キャラ状態・視覚的継承（対角力線・衝撃波など）の連続性。未渡しなら N/A（評価対象外）。
     - **E3 構図とカメラアングル**: `camera_angle` / `perspective_intensity` が感情とスケール変化を支えているか、ページ内のズーム遷移が意図的か。
     - **E4 見せ場の配置**: `instructions` で宣言された見せ場（「★見せ場コマ」「★ページの鍵」などのマーカーまたは強調表現）に対し、`height_ratio` / `layout_type` / `scale` がそれを強調しているか。
     - **E7 描写密度のメリハリ**: 見せ場コマの `description` が厚く、つなぎコマは簡潔という緩急があるか。
- **評価結果の schema** (Zod で AI SDK の `generateObject` に渡す):
  ```ts
  type EvaluationResult = {
    passed: boolean;
    axes: {
      E1: { score: 1|2|3|4|5 | null; issues: string[]; source: "structural" };
      E2: { score: 1|2|3|4|5 | null; issues: string[]; source: "llm" | "skipped" };
      E3: { score: 1|2|3|4|5 | null; issues: string[]; source: "llm" | "skipped" };
      E4: { score: 1|2|3|4|5 | null; issues: string[]; source: "llm" | "skipped" };
      E5: { score: 1|2|3|4|5 | null; issues: string[]; source: "structural" };
      E6: { score: 1|2|3|4|5 | null; issues: string[]; source: "structural" };
      E7: { score: 1|2|3|4|5 | null; issues: string[]; source: "llm" | "skipped" };
    };
    summary: string; // 改訂ステップへの指示の基礎になる総括
  };
  ```
- **合格基準**: 構造軸（E1/E5/E6）は全て `score >= 4`、美学軸（E2/E3/E4/E7）は評価対象の軸がすべて `score >= 3`。E2 は `previousPage` 未渡しの場合 `null` / `"skipped"` として合格判定から除外。
- **根拠**:
  - 構造チェックを先に行うことで、明らかな違反で LLM 呼び出しを浪費しない（コスト/レイテンシ両面で有利）。
  - 構造チェックは deterministic なので、同じ入力で同じ issue を出す。改訂 step のプロンプトも安定する。
  - 美学評価は LLM にしか判定できない領域にのみ割り当てることで、評価モデルの責務が明確化する。
- **`previousPage` の受け渡し**: ワークフロー入力を `{ prompt: string, previousRunId?: string }` に拡張。`previousRunId` が指定されていれば、ワークフロー冒頭の step で `workflow_runs.result_yaml` を読み、パースして `previousPage: MangaYaml` を後続 step に引き渡す。
- **代替案**:
  - (a) 全 7 軸を LLM で一括評価 → コスト高、構造違反の検出が確率的。
  - (b) 全 7 軸をコードで評価 → E3/E4/E7 は aesthetic judgment が必要で、コードでは実装できない。
- **採用理由**: コスト / 検出精度 / 改訂プロンプトの安定性のバランスが最良。

### D10. Workflow SDK が管理する run 状態と、`workflow_runs` テーブルの責務分離

- **選択**:
  - Workflow SDK 自体が保持するもの: event log、stream chunk、step 実行状態（`getRun(runId)` で取得可能）。
  - `workflow_runs` テーブルが追加で持つもの: アプリケーションレベルのメタデータ（入力プロンプト、ユーザー、最終 YAML、収束状態、人間可読ステータス、タイムスタンプ、一覧クエリ用のインデックス）。
  - 重複しそうな領域（例: `status`）は `workflow_runs` 側を「アプリが解釈した状態」の source of truth とし、SDK の内部状態は参照扱い。
- **根拠**: SDK のストレージはアプリからは直接クエリしづらく（低レベル API）、一覧表示や認可には不向き。メタデータ層を分離することで責務がクリアになり、将来別 workflow を足しても同じパターンで拡張できる。
- **トランザクション境界**: step 内で `updateRunStatus` を呼ぶ順序はワークフロー関数で制御する。step 自体は冪等に（`WHERE id = runId` の update）書く — 重複呼び出しでも副作用が累積しないこと。

## Risks / Trade-offs

- **[Risk] 改訂ループが毎回上限到達し続ける（評価モデルが厳しすぎる）** → Mitigation: `evaluator` 側のプロンプトに合格基準を明文化。かつ `MAX_ITER` を環境変数で調整可能にしておく。observability ダッシュボードで `iterationsUsed` 分布を見て調整。
- **[Risk] Bedrock 側のクォータ不足で step が大量 retry → コスト爆発** → Mitigation: step の retry 上限を既定 3 のままにし、`FatalError` 判定を広めに（スロットル系の恒常エラーは `FatalError` へ）。本番前にリージョン／モデルごとのクォータを申請。
- **[Risk] Workflow の決定性違反（workflow 関数内で非決定値を使ってしまう）** → Mitigation: workflow 関数には `Math.random`/`Date`（SDK が fixed 化しているので実は安全）以外の非決定副作用を入れない。レビュー時にこのルールをチェック。補足として、(a) 進捗イベントに**フェーズごとに異なる実時刻**を載せたい場合、および (b) `process.env` を読みたい場合は、本体に直書きせず step 内で行う（本体の `new Date()` は replay 決定性のため全呼び出しで同一値に固定化される。`process.env` はサンドボックス環境では非決定要素扱い）。本ワークフローでは `workflows/manga-generation/index.ts` の `nowIso()` / `getMaxIter()` を step 化することでこのパターンを踏襲。
- **[Risk] ストリーム lock の未解放で step が hang し無駄な課金** → Mitigation: `try { write } finally { writer.releaseLock() }` を徹底。`progress.ts` に共通ヘルパを置いて安全に書き込む。
- **[Risk] 大きな YAML をイベントログに何度も載せることで round-trip コストが嵩む** → Mitigation: YAML 本体は step の return 値としてのみ扱い、`progress` ストリームには diff サマリやフェーズ名だけ流す。最終 YAML はワークフロー戻り値として取得（`run.returnValue`）。
- **[Trade-off] resumable stream の負の `startIndex` はライブストリームで相対解決 → 正確なページネーションは不可（SDK ドキュメント明記）** → 本チェンジでは `startIndex >= 0` のみを正当な入力とし、クライアントは必ず最後に受信した index を保持する実装にする。
- **[Trade-off] `DurableAgent` を使わないため、将来 tool-call が必要になったら移行コストが発生** → 移行は step 単位の置き換えで局所化できるので、当面のシンプルさを優先。
- **[Risk] `workflow_runs.status` と SDK 内部状態の乖離（テーブル更新前にプロセスがクラッシュ）** → Mitigation: ステータス更新を step 化することで SDK の retry に乗せる。また、ルートハンドラの read パスでは SDK 側 `getRun(runId)` の状態も参照し、乖離時は SDK 側を真とする回復ロジックを `app/api/manga-workflows/[runId]/result` に実装。
- **[Risk] ローカル Docker Postgres と本番 Postgres のバージョン乖離** → Mitigation: `docker-compose.yml` で `postgres:16-alpine` を固定。本番側も Postgres 16 系を選択。`drizzle.config.ts` で同じマイグレーション出力を双方に適用。

## Migration Plan

本チェンジはグリーンフィールド（対象機能が未実装）。互換性破壊なし。デプロイ手順:

1. 依存追加: `@ai-sdk/amazon-bedrock`, `ai`, `zod`, `drizzle-orm`, `postgres`, `drizzle-kit`（dev）を `npm install`。`workflow` は既に導入済み、`@workflow/ai` は将来 `DurableAgent` 導入時に追加。
2. `next.config.ts` を `withWorkflow()` でラップ。`drizzle.config.ts` を追加。
3. `docker-compose.yml` で Postgres 16 サービスを定義。`docker compose up -d` でローカル DB を起動。
4. 環境変数を `.env.local` と Vercel プロジェクト設定に追加: `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `BEDROCK_PRIMARY_MODEL_ID`, `BEDROCK_EVALUATOR_MODEL_ID`, `DATABASE_URL`, `MANGA_MAX_REVISION_ITER`（任意）。
5. `db/schema.ts` を定義 → `npx drizzle-kit generate` で migration 生成 → `npx drizzle-kit migrate` でローカル DB に適用。
6. `workflows/manga-generation/` と `app/api/manga-workflows/` を実装。
7. ローカルで `npm run dev` → `curl -X POST` で起動 → `npx workflow web` でトレース確認 → Postgres の `workflow_runs` レコードを目視確認。
8. 本番 DB（Vercel Postgres / Neon / Supabase のいずれか）を用意し、`DATABASE_URL` を本番環境変数に設定。migration を本番 DB にも適用。
9. Vercel にデプロイ（Fluid Compute 有効推奨）。本番で runId の払い出し、events 購読、result 取得、一覧取得を E2E で検証。

ロールバック: API ルートと `workflows/` を削除し、`next.config.ts` から `withWorkflow` ラップを外せば無害化。DB は `workflow_runs` テーブルを drop すれば完全にクリーンアップ可能。既存機能に依存していないので影響範囲は局所的。

## Open Questions

1. ~~MangaYaml スキーマの具体~~ → **Resolved (D11)**: `memo.md` の 3 サンプルを出典に、enum 最小・自由記述最大の方針。詳細は `manga-yaml-generation` spec で確定。
2. ~~評価モデルの評価軸~~ → **Resolved (D12)**: E1〜E7 の 7 軸、構造 3 軸（コード）+ 美学 4 軸（LLM）の 2 段構成。詳細は `multi-model-evaluation` spec で確定。
3. **プライマリ / エバリュエータのモデル ID 初期値**: Bedrock 上でどの Claude / Nova を使うか。開発環境ではコスト重視、本番では品質重視のデフォルトを用意するか。
4. **認可**: `runId` を知っていれば誰でも events を購読できる初期設計で良いか、それとも `workflow_runs.user_id` で紐づけて認可するか。認証基盤は本チェンジ外だが、テーブルスキーマ側は `user_id` nullable で準備しておく（D9 参照）。
5. **本番 Postgres の選定**: Vercel Postgres / Neon / Supabase のどれを採用するか。いずれも postgres-js + Drizzle 互換だが、料金・リージョン・運用負荷で差が出る。
6. **見せ場マーカーの書式**: `instructions` 本文中の「★見せ場コマ」「★ページの鍵」などの emphasis 記号をどのように機械検出するか。正規表現ベースで十分か、もしくは `highlights: string[]` のような別フィールドを MangaYaml に追加するか（specs で判断）。
