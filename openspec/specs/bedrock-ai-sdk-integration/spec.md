# bedrock-ai-sdk-integration Specification

## Purpose
TBD - created by archiving change manga-generation-workflow. Update Purpose after archive.
## Requirements
### Requirement: AI SDK の Bedrock provider を使用する

システムは Bedrock 経由の LLM 呼び出しに `@ai-sdk/amazon-bedrock` パッケージを SHALL 使用する。OpenAI その他の直接 SDK は使用しない。`@workflow/ai` は本チェンジでは導入せず、将来 tool-call ループが必要になった時点で導入する。

#### Scenario: provider のインポート
- **WHEN** モデル呼び出し step が Bedrock provider をインポートする
- **THEN** `import { bedrock } from "@ai-sdk/amazon-bedrock"` の形でインポートされる

#### Scenario: OpenAI 等の他 provider 使用禁止
- **WHEN** コードに `@ai-sdk/openai` や `openai` の import が含まれる
- **THEN** レビューで差し戻し対象となる（本チェンジ範囲では使用不可）

### Requirement: 環境変数による認証情報設定

システムは以下の環境変数を SHALL 参照する:

- `AWS_REGION`: Bedrock リージョン（必須、例 `"us-east-1"`）
- `AWS_ACCESS_KEY_ID`: IAM ユーザーのアクセスキー（必須、ただし IAM ロール利用時は省略可）
- `AWS_SECRET_ACCESS_KEY`: IAM ユーザーのシークレットキー（必須、IAM ロール時は省略可）
- `BEDROCK_PRIMARY_MODEL_ID`: プライマリモデルの Bedrock モデル ID
- `BEDROCK_EVALUATOR_MODEL_ID`: エバリュエータモデルの Bedrock モデル ID

これらは `.env.local`（開発）と Vercel 環境変数（本番）で設定される。

#### Scenario: AWS_REGION 未設定
- **WHEN** `AWS_REGION` が未設定の環境でモデル呼び出しが発生する
- **THEN** step は `FatalError` または Bedrock SDK の設定エラーで即時失敗する

### Requirement: モデル呼び出しユーティリティ `workflows/manga-generation/models.ts`

システムは `workflows/manga-generation/models.ts` にプライマリ／エバリュエータ用のモデルファクトリを SHALL 提供する:

```ts
import { bedrock } from "@ai-sdk/amazon-bedrock";

export function getPrimaryModel() {
  const id = process.env.BEDROCK_PRIMARY_MODEL_ID;
  if (!id) throw new FatalError("BEDROCK_PRIMARY_MODEL_ID is not set");
  return bedrock(id);
}

export function getEvaluatorModel() {
  const id = process.env.BEDROCK_EVALUATOR_MODEL_ID;
  if (!id) throw new FatalError("BEDROCK_EVALUATOR_MODEL_ID is not set");
  return bedrock(id);
}
```

他の step はこのファクトリ経由でモデルを取得し、モデル ID を直接参照しない。

#### Scenario: プライマリモデル取得
- **WHEN** `generateMangaYaml` が `getPrimaryModel()` を呼ぶ
- **THEN** `BEDROCK_PRIMARY_MODEL_ID` に設定された ID の Bedrock model インスタンスが返る

#### Scenario: エバリュエータモデル取得
- **WHEN** `evaluateMangaYaml` が `getEvaluatorModel()` を呼ぶ
- **THEN** `BEDROCK_EVALUATOR_MODEL_ID` に設定された ID の Bedrock model インスタンスが返る

### Requirement: 構造化出力は `generateObject` + Zod

システムは MangaYaml 生成・改訂・評価の LLM 呼び出しすべてを AI SDK の `generateObject({ model, schema, prompt | messages })` で SHALL 実装する。schema は Zod で定義する。生テキスト生成 (`generateText`) は使用しない。

#### Scenario: MangaYaml 生成
- **WHEN** `generateMangaYaml` が Bedrock を呼ぶ
- **THEN** `generateObject({ model: getPrimaryModel(), schema: MangaYamlSchema, messages: [...] })` の形で呼び出される

#### Scenario: スキーマ違反時の挙動
- **WHEN** モデル出力が Zod schema を満たさず、AI SDK が parse エラーを投げる
- **THEN** step が retry される（既定 3 回）。すべて失敗したら `FatalError` で終了

### Requirement: Bedrock 固有のエラー扱い

システムは Bedrock の以下のエラーを適切に分類して SHALL 処理する:

- `ThrottlingException` (429): retryable（SDK の既定 retry に任せる）
- `ServiceQuotaExceededException`: FatalError（クォータ不足は自動復旧しないため）
- `AccessDeniedException`: FatalError（認証設定が壊れている）
- `ValidationException`: FatalError（リクエスト形式が不正）
- `InternalServerException` (5xx): retryable

分類は `workflows/manga-generation/models.ts` の try-catch ラッパーで行う。

#### Scenario: ThrottlingException での retry
- **WHEN** Bedrock が `ThrottlingException` を返す
- **THEN** step は throw するだけで、SDK が自動 retry する

#### Scenario: クォータ超過での即時失敗
- **WHEN** Bedrock が `ServiceQuotaExceededException` を返す
- **THEN** ラッパーが `FatalError("Bedrock quota exceeded")` を投げ、retry なしで終了する

