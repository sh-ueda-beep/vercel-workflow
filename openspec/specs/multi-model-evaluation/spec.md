# multi-model-evaluation Specification

## Purpose
TBD - created by archiving change manga-generation-workflow. Update Purpose after archive.
## Requirements
### Requirement: 評価は 2 段構成（構造チェック → 美学評価）

システムは `evaluateMangaYaml` step を `"use step"` ディレクティブ付きで SHALL 実装する。評価は以下の 2 段構成で行う:

1. **構造チェック（コード）**: E1・E5・E6 を deterministic に判定。
2. **美学評価（LLM）**: 構造チェックのすべての軸が ≥ 4 の場合のみ、エバリュエータモデルで E2・E3・E4・E7 を判定。構造チェックが 1 軸でも < 4 なら LLM は呼び出さない（early return）。

評価結果は `EvaluationResult`（本仕様で定義）として返す。

#### Scenario: 構造チェック全通過で美学評価へ進む
- **WHEN** E1・E5・E6 すべてのスコアが 4 以上
- **THEN** step はエバリュエータモデル（`BEDROCK_EVALUATOR_MODEL_ID`）を呼び出し、E2・E3・E4・E7 のスコアと issues を取得する

#### Scenario: 構造チェック不合格で LLM 呼び出しを省略
- **WHEN** E5 のスコアが 2（未定義キャラ参照あり）
- **THEN** step は LLM を呼ばず、E2/E3/E4/E7 を `{ score: null, issues: [], source: "skipped" }` として `passed: false` を返す

### Requirement: E1 読み順整合性（構造軸）

システムは `writing-mode: vertical-rl` を前提として、以下を SHALL 検証する:

- Row の配列順が `row` 値の昇順（上→下）であること。
- ページ内すべての Panel の `number` が Row を跨いで昇順連番であること。
- 同一 Row 内で Panel の `number` は、レイアウト規則上「右→左」の順に並ぶこと（`page_position` に `"*-right"` が出る Panel の `number` は、同 Row 内で `"*-left"` を持つ Panel の `number` より小さい）。
- Line の `char_text_position` が、`vertical-rl` 読み順で後続の Line を上流の位置に置いていないこと（同一 character の `lines[]` 内で、N+1 件目が N 件目より上流に配置されていれば警告）。

score は 5（全検証 OK）から減点方式で算出し、issue をすべて列挙する。

#### Scenario: Row 内の左右配置が読み順と矛盾
- **WHEN** Row 2 に `number: 2` かつ `page_position: "middle-left"` の Panel と `number: 3` かつ `page_position: "middle-right"` の Panel がある
- **THEN** E1 の issue に `"Row 2: number 昇順と page_position の左右配置が矛盾"` を追加し、score を 1 減点する

#### Scenario: 同一キャラの Line が読み順逆転
- **WHEN** ある PanelCharacter の `lines[0].char_text_position = "bottom-left"`, `lines[1].char_text_position = "top-right"`
- **THEN** E1 の issue に読み順逆転の警告を追加し、score を 1 減点する

### Requirement: E5 キャラ整合性（構造軸）

システムは以下を SHALL 検証する:

- すべての Panel の `characters[].name` が、同一 `comic_page.character_infos[].name` のいずれかに一致する。
- Panel 直下 `lines[]` に紐づくキャラ参照が必要な場合も同様に整合する（Panel 直下の `lines` はキャラに紐づかない地の文／モブ台詞として扱うため、参照制約は緩和）。
- 同一 Panel 内で同じキャラ名が 2 回以上出現しないこと。

#### Scenario: 未定義キャラを検出
- **WHEN** `characters[].name = "ゼン"` だが `character_infos` に `"ゼン"` が存在しない
- **THEN** E5 の issue に `"未定義キャラ参照: ゼン"` を追加し、score を 2 減点する

#### Scenario: 同一 Panel でキャラ重複
- **WHEN** Panel の `characters[]` に `"セイ"` が 2 件含まれる
- **THEN** E5 の issue に重複警告を追加し、score を 1 減点する

### Requirement: E6 セリフ種別と吹き出し形状の対応（構造軸）

システムは以下を SHALL 検証する:

- 推奨対応:
  - `type: "speech"` → `balloon_shape: "丸"`
  - `type: "thought"` → `balloon_shape: "雲"`
  - `type: "monologue"` → `balloon_shape: "枠なし"`
- 対応から外れる場合は issue を追加し、score を 1 減点（1 違反あたり）する。
- `instructions` 本文中に「丸吹き出し（speech）は使わない」「雲型のみ」などの禁則文が存在する場合、本文中の Line で禁則違反があれば追加で 2 減点する。

禁則文の検出は正規表現ベース:
- `/丸吹き出し.*使わない/` → `balloon_shape: "丸"` を禁止
- `/雲型(?:または枠なし)?(?:のみ|だけ)?/` → `balloon_shape` が `"雲" | "枠なし"` 以外を禁止

#### Scenario: speech に雲型を使用
- **WHEN** `type: "speech"` かつ `balloon_shape: "雲"`
- **THEN** E6 の issue に `"speech に雲型使用"` を追加し、score を 1 減点する

#### Scenario: instructions の禁則に違反
- **WHEN** `instructions` に `"丸吹き出し（speech）は使わない"` が含まれ、本文の Line に `balloon_shape: "丸"` が 2 件存在する
- **THEN** E6 の issue に禁則違反を追加し、score を 2 減点する（1 件あたりではなく禁則まとめ）

### Requirement: E2 前ページ連続性（美学軸・LLM）

システムは `previousPage` が渡された場合のみ E2 を SHALL 評価する。LLM に以下を指示して判定する:

- background の視覚継承（場所・時刻・天候の連続）
- キャラの状態・配置・装備の連続
- 対角力線・衝撃波・光線など視覚モチーフの継承
- ストーリー上の時系列整合（前ページ末と今ページ頭の接続）

スコアは 1〜5 の integer。`previousPage` が未渡しの場合は `{ score: null, source: "skipped" }`。

#### Scenario: 前ページ未渡しでスキップ
- **WHEN** `previousPage` が `undefined`
- **THEN** E2 は `{ score: null, issues: [], source: "skipped" }` として合格判定から除外される

#### Scenario: 前ページとの連続性を評価
- **WHEN** `previousPage` が渡され、背景の場所が「城壁」から「食堂内部」に飛ぶ
- **THEN** LLM は場所不整合を issue に挙げ、score を 2 以下に設定する

### Requirement: E3 構図とカメラアングル（美学軸・LLM）

システムは LLM に以下の観点で判定を SHALL 要求する:

- `camera_angle` と `perspective_intensity` が Panel の感情的・物理的スケールに合致しているか
- ページ内の camera shift（例 WIDE → CLOSE）が意図的な emotional pacing に寄与しているか
- 見せ場コマの camera 選択が強調に寄与しているか

スコアは 1〜5 の integer。

#### Scenario: ズーム遷移が機能している
- **WHEN** Panel 1 = `medium`、Panel 2 = `extreme wide top-down`、Panel 3 = `extreme close-up`
- **THEN** LLM は「WIDE → EXTREME CLOSE のジェットコースター的遷移」を高評価として score 5 を返す

### Requirement: E4 見せ場の配置（美学軸・LLM）

システムは LLM に以下の観点で判定を SHALL 要求する:

- `instructions` 本文中の見せ場マーカー（`★`、「★見せ場コマ」「★ページの鍵」「心臓」「着地点」などの強調語）を検出し、対応する Panel を特定する。
- 該当 Panel の `height_ratio`（所属 Row 経由）・`layout_type`（"1カラム（全幅）" など）・`scale`（> 1 か）が見せ場強調に寄与しているか。

スコアは 1〜5 の integer。見せ場マーカーが検出できない場合は、自動的に最も大きな Panel を見せ場候補として扱う。

#### Scenario: 見せ場コマが小コマに配置されている
- **WHEN** `instructions` で `"★見せ場コマ"` と宣言された Panel が `height_ratio: "15%"` の Row 内の分割コマにある
- **THEN** LLM は issue に `"見せ場コマが小コマ配置"` を挙げ、score を 2 以下に設定する

### Requirement: E7 描写密度のメリハリ（美学軸・LLM）

システムは LLM に以下の観点で判定を SHALL 要求する:

- 見せ場コマの `description` が十分な詳細度を持つか（概ね 150 字以上を目安）。
- つなぎコマの `description` が簡潔で、見せ場との緩急が生まれているか。
- `depth_layers` の各レイヤーが見せ場コマでは具体的に、つなぎコマでは最小限に記述されているか。

スコアは 1〜5 の integer。

#### Scenario: 全コマが一律に厚い描写
- **WHEN** 全 Panel の `description` が 300 字超で、見せ場との差別化がない
- **THEN** LLM は issue に `"描写密度が一律"` を挙げ、score を 3 以下に設定する

### Requirement: EvaluationResult の構造

システムは以下の型で評価結果を SHALL 返す:

```ts
type AxisScore = 1 | 2 | 3 | 4 | 5;

type AxisResult =
  | { score: AxisScore; issues: string[]; source: "structural" | "llm" }
  | { score: null; issues: string[]; source: "skipped" };

type EvaluationResult = {
  passed: boolean;
  axes: {
    E1: AxisResult; // structural
    E2: AxisResult; // llm | skipped
    E3: AxisResult; // llm
    E4: AxisResult; // llm
    E5: AxisResult; // structural
    E6: AxisResult; // structural
    E7: AxisResult; // llm
  };
  summary: string;
};
```

`summary` は LLM が改訂ステップ向けに総括した自由記述（structural 段階で失敗した場合はコードが生成する簡易総括）。

#### Scenario: 結果に全軸が含まれる
- **WHEN** 評価が完了する
- **THEN** 返り値の `axes` には E1〜E7 の 7 キーがすべて存在する

### Requirement: 合格基準

システムは以下の条件を **すべて** 満たす場合に `passed: true` を SHALL 返す:

- 構造軸（E1・E5・E6）のスコアがすべて 4 以上
- 美学軸のうち `source != "skipped"` のものすべてが 3 以上

いずれかを満たさない場合は `passed: false`。

#### Scenario: 構造 4/美学 3 で合格
- **WHEN** E1=5, E5=4, E6=4, E2=3, E3=3, E4=3, E7=3
- **THEN** `passed: true`

#### Scenario: 構造 3 で不合格
- **WHEN** E1=3, E5=5, E6=5, E2=5, E3=5, E4=5, E7=5
- **THEN** `passed: false`（E1 が 4 未満）

#### Scenario: previousPage 未渡しでも他軸で合格可能
- **WHEN** E1=5, E5=5, E6=5, E2=null(skipped), E3=4, E4=4, E7=4
- **THEN** `passed: true`（E2 は合格判定から除外）

### Requirement: LLM 呼び出しの実装

システムは美学評価の LLM 呼び出しを、AI SDK の `generateObject` に `@ai-sdk/amazon-bedrock` provider と `EvaluationResult` のうち美学 4 軸の Zod schema を渡す形で SHALL 実装する。モデル ID は `BEDROCK_EVALUATOR_MODEL_ID`。

#### Scenario: エバリュエータモデル未設定
- **WHEN** `BEDROCK_EVALUATOR_MODEL_ID` が未設定で `evaluateMangaYaml` が呼ばれる
- **THEN** step は `FatalError("BEDROCK_EVALUATOR_MODEL_ID is not set")` を投げる

#### Scenario: LLM スキーマ違反
- **WHEN** エバリュエータモデルの出力が美学 4 軸の Zod schema を満たさない
- **THEN** step は Workflow SDK の既定 retry（最大 3 回）で再試行し、3 回失敗したら `FatalError` を投げる

### Requirement: 改訂ループの上限

システムは漫画生成ワークフロー内での「評価 → 改訂」のイテレーション回数を `MAX_ITER` で SHALL 制限する。`MAX_ITER` は環境変数 `MANGA_MAX_REVISION_ITER` で上書き可能（既定値 2）。上限到達時はその時点の最新 YAML を結果とし、`workflow_runs.status = "max_iter"` を記録する。

#### Scenario: 上限到達
- **WHEN** 改訂ループが `MAX_ITER = 2` の状態で 3 回目の評価も `passed: false` を返す
- **THEN** ワークフローは最後の YAML を返して正常終了し、`workflow_runs.status = "max_iter"` に更新する

#### Scenario: 早期収束
- **WHEN** 初回評価で `passed: true` が返る
- **THEN** 改訂 step は呼ばれず、`workflow_runs.status = "converged"`, `iterationsUsed = 0` で終了する

