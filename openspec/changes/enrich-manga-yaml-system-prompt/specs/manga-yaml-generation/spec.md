## MODIFIED Requirements

### Requirement: MangaYaml の生成 step (`generateMangaYaml`)

システムは `generateMangaYaml` step を `"use step"` ディレクティブ付きで SHALL 実装する。入力は `{ prompt: string, previousPage?: PreviousPage }`、出力は `MangaYaml`。モデル呼び出しは AI SDK の `generateText` に `output: Output.object({ schema: MangaYamlSchema })` と `@ai-sdk/amazon-bedrock` provider を渡す形で行い、出力は `MangaYamlSchema.safeParse` による二重検証を経る。モデル ID は環境変数 `BEDROCK_PRIMARY_MODEL_ID` で制御する。

step が `generateText` に渡す `system` 文字列（`SYSTEM_PROMPT`）は、以下をすべて散文で含む:

1. **絶対制約** — writing-mode 固定、height_ratio 合計 95〜105%、Panel.number ページ内昇順連番、`characters[].name` の character_infos 参照、吹き出し対応（speech/thought/monologue ↔ 丸/雲/枠なし）、instructions 本文の禁則遵守、出力は MangaYaml の object のみ
2. **ページ構築の思考順序 5 ステップ** —
   (1) 感情ビート分解（`comic_page.instructions` に `(N)【感情タグ】` の番号リストと `★` 見せ場指定、末尾にメリハリ・ズーム構造を書く）
   (2) Row 配分（layout_type の選択肢: 1 カラム全幅 / 左右均等 / 左右非対称 / 3 分割 / 対角分割 / 対角分割+カットイン / 斜め平行四辺形 / 薄い横長）
   (3) Panel 充填（description 3+ 文かつ 5 観点 {カメラ/被写体/環境/動作/感情} のうち 3+ 観点 / depth_layers 3 層実質記述 / pose 身体動作の具体記述 / emotion は層重ね）
   (4) 前ページ連続性の扱い（name 同定・外見引継ぎ・時間/場所明示）
   (5) 出力前自己検査チェックリスト
3. **撮影・演出用語辞書** — 対角分割 / 対角カットイン / 斜め平行四辺形 / 全幅「間」/ POV / ★見せ場 / 逆光リム / Dutch-angle / ベタフラッシュ / 集中線・スピード線・振動線 / スクリーントーン / ズーム構造 / 対比カット（各 1 行説明付き）
4. **典型構成パターン** — 会話+情景 / 戦闘 / 心理 / 導入紹介 の 4 種を、Row 1〜3 の役割例と共に提示
5. **よくある失敗例** — description 1 文のみ / depth_layers 全「なし」/ pose 「立っている」のみ / emotion 単一語 / instructions 1 行 / 全コマ同 scale / 未定義 name 参照 / 吹き出し型不一致 / 1 コマ 5 人以上 等の否定例

#### Scenario: 通常の初回生成
- **WHEN** `prompt` が与えられ、`previousPage` が `undefined`
- **THEN** step は上記 5 要素を含む `SYSTEM_PROMPT` と `prompt` をモデルに渡し、`MangaYamlSchema` を満たす object を返す

#### Scenario: 前ページ継続での生成
- **WHEN** `previousPage` が渡される
- **THEN** step は user プロンプトに前ページの YAML/JSON 表現を含め、`SYSTEM_PROMPT` Step 4 の連続性ルールに従った YAML を生成する

#### Scenario: Bedrock 一過性エラーでの retry
- **WHEN** Bedrock が 429 (Too Many Requests) を返す
- **THEN** Workflow SDK の既定 retry（最大 3 回）で自動再試行される

#### Scenario: Zod スキーマ違反
- **WHEN** モデル出力が `MangaYamlSchema` を満たさない
- **THEN** step は `FatalError` を投げ、retry せずワークフロー全体をエラー終了させる

#### Scenario: AI_NoObjectGeneratedError による Output 失敗
- **WHEN** `generateText` が `AI_NoObjectGeneratedError` を投げる
- **THEN** step は原因メッセージと raw text snippet（先頭 600 文字）を含む `FatalError` に変換して再 throw する

#### Scenario: SYSTEM_PROMPT に思考順序 5 ステップが含まれる
- **WHEN** 実装された `SYSTEM_PROMPT` の中身を検査する
- **THEN** 感情ビート分解 / Row 配分 / Panel 充填 / 前ページ連続性 / 自己検査 の 5 見出しが順序どおり含まれる

#### Scenario: SYSTEM_PROMPT に撮影語彙辞書が含まれる
- **WHEN** 実装された `SYSTEM_PROMPT` の中身を検査する
- **THEN** 「対角分割」「対角カットイン」「斜め平行四辺形」「全幅『間』」「POV」「★見せ場」「逆光リム」「Dutch-angle」「ベタフラッシュ」「ズーム構造」を含む辞書セクションが存在する
