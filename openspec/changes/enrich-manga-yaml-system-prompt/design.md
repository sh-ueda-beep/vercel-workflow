## Context

現行 `SYSTEM_PROMPT`（約 10 行）が薄すぎて、`docs/commic/` 相当の普通の青年マンガページを再現できない。本 change は「prompt 本文を直接濃くする」だけの最小変更であり、新規ファイル・モジュール分離・テスト追加・env トグルは一切行わない。

## Goals / Non-Goals

**Goals:**

- `generateYaml.ts` 内の `SYSTEM_PROMPT` 定数を、`docs/yaml/` の手本と `docs/commic/` の再現目標を踏まえた具体的な指示・辞書・構成パターンを含む内容に差し替える
- step 関数シグネチャ・スキーマ・エラーハンドリング・環境変数を維持する

**Non-Goals:**

- 新規ファイル追加 / モジュール分離 / 純関数抽出 / テスト整備 / env トグル
- `evaluateYaml` / `reviseYaml` / workflow index の変更
- `MangaYamlSchema` の変更（密度契約は prompt 指示のみ、Zod 強制なし）
- Few-shot 例のインライン埋込や fixture ファイル同梱（SYSTEM_PROMPT の散文指示のみで伝える）
- 画像入力の受け付け

## Decisions

### D1. 拡充は `SYSTEM_PROMPT` 定数の文字列書き換えだけで行う

同ファイル内の 1 箇所 edit で済ませる。該当定数を定数のまま保持し、生成ステップ側の呼び出しは不変（`generateText({ system: SYSTEM_PROMPT, ... })`）。

**代替案:** 別ファイルに切り出して import する → 却下。モジュール追加は今回のスコープではない。prompt を「その場で読める」状態に保つほうが保守しやすい。

### D2. few-shot 例は本文中の散文指示で代替する

`docs/yaml/` の手本から学んだ構造・語彙・パターンを、具体例の YAML ブロックとして埋め込むのではなく、散文の「典型構成」「用語辞書」「失敗例」として記述する。

**代替案:** 手本 yaml 1〜2 件を inline で貼り付ける → 却下。トークン量が跳ね上がり、SYSTEM_PROMPT 定数の可読性が崩れる。散文指示で密度要件を明文化するほうが LLM の over-fit も避けられる。

### D3. 密度契約は prompt 指示のみ（schema 変更なし）

- `description` 3 文以上 + 5 観点中 3 観点以上
- `depth_layers` 3 層すべて実質記述
- `pose` は身体動作の具体記述（「立っている」のみ禁止）
- `emotion` は層を重ねた具体記述（単一語禁止）

これらは SYSTEM_PROMPT 本文と「よくある失敗」セクションに書く。`MangaYamlSchema` の Zod 制約は変更しない（変更は evaluate/revise にも波及するため別 change）。

## Risks / Trade-offs

- [トークン増（system が 10 行 → 170 行、~3〜5k tokens）] → 初回収束率の向上で revise ループのコストと相殺を狙う。実測で過剰なら SYSTEM_PROMPT を圧縮する別 change で対応
- [over-fit：LLM が「典型構成」や「よくある失敗」例に過剰に引きずられ、出力がパターン化する] → 典型構成は「パターン」として提示し、「必須ではない」ことを含意する書き方にする。実測で問題が出たら表現を調整
- [手本 yaml 更新時に SYSTEM_PROMPT との乖離] → `docs/yaml/` は SSOT だが SYSTEM_PROMPT は抽象化された指示なので、直接同期は不要。手本の傾向が大きく変わった場合のみ本 change と同様に SYSTEM_PROMPT を書き直す
