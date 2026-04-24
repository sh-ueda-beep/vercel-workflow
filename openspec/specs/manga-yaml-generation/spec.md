# manga-yaml-generation Specification

## Purpose
TBD - created by archiving change manga-generation-workflow. Update Purpose after archive.
## Requirements
### Requirement: MangaYaml ルートオブジェクト

システムは `comic_page` をトップレベルキーとするオブジェクトを MangaYaml の正規形式として SHALL 定義する。`comic_page` 配下にメタデータ・`character_infos`・`page_structure` を含む。

#### Scenario: 必須キーの欠落を拒否する
- **WHEN** 生成された MangaYaml に `comic_page.page_structure` が存在しない
- **THEN** 構造チェックは失敗し、該当 issue を `evaluateYaml` の E5 へ伝播する

#### Scenario: ルート以外のトップレベルキーを禁止する
- **WHEN** MangaYaml のトップレベルに `comic_page` 以外のキーが存在する
- **THEN** 構造チェックは失敗し、issue `"トップレベルキーは comic_page のみ許可"` を返す

### Requirement: メタフィールドの定義と語彙

システムは `comic_page` 直下に以下のメタフィールドを SHALL 受け入れる。語彙の制約は以下のとおり。

- `language`: 自由記述 string（必須）
- `style`: 自由記述 string（必須）
- `writing-mode`: enum `"vertical-rl" | "horizontal-tb"`（必須、初期値 `"vertical-rl"`）
- `color_mode`: enum `"白黒" | "カラー" | "2色"`（必須）
- `aspect_ratio`: `"N:N"` または `"N:N.N"` 形式の string（必須）
- `note`: 自由記述 string（任意）
- `consistency`: 自由記述 string（任意）
- `instructions`: 自由記述複数行 string（必須）

#### Scenario: writing-mode が未知の値
- **WHEN** `writing-mode` に `"vertical-lr"` が指定される
- **THEN** Zod バリデーションが失敗し、FatalError が投げられてワークフローは停止する

#### Scenario: aspect_ratio の形式違反
- **WHEN** `aspect_ratio` が `"1.4"` のように `N:N` 形式でない
- **THEN** Zod バリデーションが失敗し、FatalError が投げられる

### Requirement: character_infos の構造

システムは `character_infos` を `{ name: string, base_prompt: string }` の配列として SHALL 受け入れる。同一ページ内で `name` は一意であり、空配列は禁止される。

#### Scenario: name の重複
- **WHEN** `character_infos` に同じ `name` を持つエントリが 2 つ存在する
- **THEN** 構造チェックは失敗し、issue `"キャラ名の重複: <name>"` を返す

#### Scenario: 空の character_infos
- **WHEN** `character_infos` が空配列である
- **THEN** Zod バリデーションが失敗し、FatalError が投げられる

### Requirement: page_structure と Row

システムは `page_structure` を 1 件以上の Row オブジェクトの配列として SHALL 受け入れる。各 Row は以下を含む:

- `row`: 1 始まりの連番 integer（必須）
- `height_ratio`: `"NN%"` 形式の string（必須）
- `layout_type`: 自由記述 string（必須）
- `panels`: Panel 配列（必須、1 件以上）

Row の `row` 値は昇順で欠番なく並ぶ。すべての Row の `height_ratio` の合計は 95〜105% の範囲内である（構造チェックが検証）。

#### Scenario: row 番号の欠番
- **WHEN** Row の `row` 値が `[1, 3]` のように欠番を含む
- **THEN** 構造チェックは失敗し、issue `"row 番号が連番でない"` を返す

#### Scenario: height_ratio 合計の逸脱
- **WHEN** Row の `height_ratio` 合計が 80% である
- **THEN** 構造チェックは失敗し、issue `"height_ratio 合計が 95〜105% の範囲外"` を返す

### Requirement: Panel の構造

システムは Panel オブジェクトを以下のフィールドで SHALL 受け入れる:

- `number`: ページ内で 1 始まり連番の integer（必須）
- `page_position`: 自由記述 string（必須、例 `"top-full"`, `"middle-right"`, `"bottom-full"`, カットインの場合は自由な補足を許可）
- `description`: 自由記述複数行 string（必須）
- `camera_angle`: 自由記述 string（必須）
- `perspective_intensity`: 自由記述 string（必須）
- `depth_layers`: `{ foreground, midground, background }` の object（必須、各フィールドは自由記述 string、値 `"なし"` を許可）
- `background`: 自由記述 string（必須）
- `characters`: PanelCharacter 配列（必須、空配列を許可）
- `effects`: string 配列（必須、空配列を許可）
- `lens_and_lighting`: 自由記述 string（任意）
- `frame`: 自由記述 string（必須、`"normal"` / `"none"` など）
- `scale`: number（任意、0.5 ≤ scale ≤ 2.0）
- `lines`: Line 配列（任意、Panel に直接付く台詞／ナレーション用）

Panel の `number` はページ全体で一意であり、Row を跨いで昇順連番となる（例: Row1 に panels 1-2、Row2 に panels 3-4）。

#### Scenario: Panel number のページ内重複
- **WHEN** 2 つの Panel が同じ `number` を持つ
- **THEN** 構造チェックは失敗し、issue `"Panel number 重複: <N>"` を返す

#### Scenario: scale の範囲外
- **WHEN** Panel の `scale` が 3.0 である
- **THEN** Zod バリデーションが失敗し、FatalError が投げられる

### Requirement: PanelCharacter の構造

システムは Panel 内の `characters[]` 要素を以下で SHALL 受け入れる:

- `name`: string（必須、`character_infos[].name` のいずれかに一致しなければならない）
- `panel_position`: 自由記述 string（必須）
- `shot`: 自由記述 string（必須、例 `"bust shot"`, `"full shot"`, `"extreme close-up"`、`"—"` でプレースホルダ許可）
- `emotion`: 自由記述 string（必須、`"—"` 許可）
- `facing`: 自由記述 string（必須、`"—"` 許可）
- `pose`: 自由記述 string（必須、`"—"` 許可）
- `camera_proximity`: 自由記述 string（必須、`"none"` を許可）
- `lines`: Line 配列（任意）

#### Scenario: 未定義キャラへの参照
- **WHEN** Panel の `characters[].name` が `"ゼン"` だが `character_infos` に `"ゼン"` が存在しない
- **THEN** 構造チェックは失敗し、issue `"未定義キャラへの参照: ゼン"` を返す（E5 に寄与）

### Requirement: Line の構造と種別・吹き出し形状の enum

システムは Line オブジェクトを以下で SHALL 受け入れる:

- `text`: string（必須、空文字禁止）
- `char_text_position`: 自由記述 string（必須、例 `"top-right"`, `"bottom-left"`）
- `type`: enum `"speech" | "thought" | "monologue"`（必須）
- `balloon_shape`: enum `"丸" | "雲" | "枠なし"`（必須）

#### Scenario: 未知の Line.type
- **WHEN** `type` が `"narration"` である
- **THEN** Zod バリデーションが失敗し、FatalError が投げられる

#### Scenario: 空テキスト
- **WHEN** Line の `text` が空文字
- **THEN** Zod バリデーションが失敗し、FatalError が投げられる

### Requirement: MangaYaml の生成 step (`generateMangaYaml`)

システムは `generateMangaYaml` step を `"use step"` ディレクティブ付きで SHALL 実装する。入力は `{ prompt: string, previousPage?: MangaYaml }`、出力は `MangaYaml`。モデル呼び出しは AI SDK の `generateObject` に `@ai-sdk/amazon-bedrock` provider と Zod で定義した `MangaYamlSchema` を渡す形で行う。モデル ID は環境変数 `BEDROCK_PRIMARY_MODEL_ID` で制御する。

#### Scenario: 通常の初回生成
- **WHEN** `prompt` が与えられ、`previousPage` が `undefined`
- **THEN** step は `BEDROCK_PRIMARY_MODEL_ID` のモデルでプロンプトを展開し、`MangaYamlSchema` を満たす object を返す

#### Scenario: 前ページ継続での生成
- **WHEN** `previousPage` が渡される
- **THEN** step はプロンプトに前ページの要約（または原文）を含め、継続性を意識した YAML を生成する

#### Scenario: Bedrock 一過性エラーでの retry
- **WHEN** Bedrock が 429 (Too Many Requests) を返す
- **THEN** Workflow SDK の既定 retry（最大 3 回）で自動再試行される

#### Scenario: Zod スキーマ違反
- **WHEN** モデル出力が `MangaYamlSchema` を満たさない
- **THEN** step は `FatalError` を投げ、retry せずワークフロー全体をエラー終了させる

### Requirement: MangaYaml の改訂 step (`reviseMangaYaml`)

システムは `reviseMangaYaml` step を `"use step"` ディレクティブ付きで SHALL 実装する。入力は `{ yaml: MangaYaml, critique: EvaluationResult }`、出力は改訂後の `MangaYaml`。改訂は patch 生成ではなく全面書き換えで行う。プライマリモデル（`BEDROCK_PRIMARY_MODEL_ID`）を使用する。

#### Scenario: critique を受けた改訂
- **WHEN** `evaluateYaml` が `passed: false` を返し、`issues` に構図の指摘が含まれる
- **THEN** `reviseMangaYaml` は元 YAML と issues を含むプロンプトで再生成し、`MangaYamlSchema` を満たす新 YAML を返す

#### Scenario: 改訂結果の Zod 違反
- **WHEN** 改訂後の出力が `MangaYamlSchema` を満たさない
- **THEN** step は `FatalError` を投げる

### Requirement: モデル設定の環境変数化

システムは以下の環境変数を SHALL 参照する:

- `BEDROCK_PRIMARY_MODEL_ID`: プライマリモデル（生成・改訂）の Bedrock モデル ID（必須）
- `BEDROCK_EVALUATOR_MODEL_ID`: エバリュエータモデルの Bedrock モデル ID（`multi-model-evaluation` が参照）
- `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`: Bedrock 認証情報（`bedrock-ai-sdk-integration` が管理）

未設定の場合、起動時に明示的なエラーメッセージ付きで失敗する。

#### Scenario: BEDROCK_PRIMARY_MODEL_ID 未設定
- **WHEN** `BEDROCK_PRIMARY_MODEL_ID` が未設定の状態でワークフローを起動する
- **THEN** `generateMangaYaml` step が `FatalError("BEDROCK_PRIMARY_MODEL_ID is not set")` を投げる

