## Why

`generateMangaYaml` step の `SYSTEM_PROMPT` は約 10 行の最小制約列挙で、`docs/yaml/` の手本 yaml が持つ密度・撮影語彙・構成パターンを一切教えていない。結果として、`docs/commic/` のような普通の青年マンガページ（会話ターン・情景コマ・カットイン・足元カット・シルエット心理切替）を yaml に起こせるだけの思考プロセスと語彙が LLM に与えられていない。SYSTEM_PROMPT を直接拡充して、再現に必要な手順と語彙を埋め込む。

## What Changes

- `workflows/manga-generation/steps/generateYaml.ts` の `SYSTEM_PROMPT` 定数のみを拡充する
- 拡充内容:
  - 思考順序 5 ステップ（感情ビート分解 → Row 配分 → Panel 充填 → 前ページ参照 → 自己検査）
  - 撮影・演出用語辞書 13 語彙（対角分割 / 対角カットイン / 斜め平行四辺形 / 「間」/ POV / ★見せ場 / 逆光リム / Dutch-angle / ベタフラッシュ / 集中線系 / スクリーントーン / ズーム構造 / 対比カット）
  - 典型構成 4 パターン（会話+情景 / 戦闘 / 心理 / 導入紹介）
  - よくある失敗 9 例（否定形で具体化）
- 新規ファイル追加なし。モジュール分離なし。テスト追加なし。環境変数追加なし
- `MangaYamlSchema` / `MangaWorkflowInput` / step 関数シグネチャ / `evaluateYaml` / `reviseYaml` / workflow 本体は一切変更しない

## Capabilities

### New Capabilities

（該当なし）

### Modified Capabilities

- `manga-yaml-generation`: 既存 Requirement「MangaYaml の生成 step (`generateMangaYaml`)」の `SYSTEM_PROMPT` 内容に関する記述を、拡充内容を反映する形で更新する。step の入出力契約・モデル呼出形式・エラーハンドリング・環境変数は不変

## Impact

- **コード**: `workflows/manga-generation/steps/generateYaml.ts` の `SYSTEM_PROMPT` 定数のみ（1 ファイル 1 箇所）
- **依存関係**: 追加なし
- **モデル呼び出しコスト**: system prompt が約 10 行 → 約 170 行に増える（≒ 3〜5k tokens 追加）。revise ループの 1 発収束率向上で相殺を期待
- **互換性**: 関数シグネチャ・スキーマ・API 不変。破壊的変更なし
