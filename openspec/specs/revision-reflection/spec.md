# revision-reflection Specification

## Purpose
TBD - created by archiving change manga-generation-workflow. Update Purpose after archive.
## Requirements
### Requirement: 評価結果の改訂ループ

システムは漫画生成ワークフロー内で「評価 → 改訂」のループを SHALL 実装する。ループの擬似コードは以下:

```
let yaml = await generateMangaYaml(prompt, previousPage)
let iter = 0
let lastEval: EvaluationResult | null = null
while (iter <= MAX_ITER):
  lastEval = await evaluateMangaYaml(yaml, previousPage)
  if lastEval.passed: break
  if iter == MAX_ITER: break
  yaml = await reviseMangaYaml(yaml, lastEval)
  iter += 1
return { yaml, iterationsUsed: iter, status: lastEval.passed ? "converged" : "max_iter" }
```

ループ内の各呼び出しは `"use step"` を持ち、Workflow SDK の durable 実行下に置かれる。

#### Scenario: 初回で合格
- **WHEN** 初回 `evaluateMangaYaml` が `passed: true` を返す
- **THEN** `reviseMangaYaml` は呼ばれず、`iterationsUsed = 0`、`status = "converged"` でワークフローが終了する

#### Scenario: 1 回改訂で収束
- **WHEN** 初回評価が `passed: false`、改訂後の 2 回目評価が `passed: true`
- **THEN** `reviseMangaYaml` が 1 回呼ばれ、`iterationsUsed = 1`、`status = "converged"` で終了する

#### Scenario: 上限到達
- **WHEN** `MAX_ITER = 2` で合計 3 回の評価すべてが `passed: false`
- **THEN** 最後の `yaml` を保持したまま終了し、`iterationsUsed = 2`、`status = "max_iter"` となる

### Requirement: 改訂は全面書き換え方式

システムは `reviseMangaYaml` の返す YAML が入力 YAML の patch でなく **完全な MangaYaml** であることを SHALL 要求する。部分的な patch 生成は採用しない。

#### Scenario: 改訂出力が完全な MangaYaml であること
- **WHEN** `reviseMangaYaml` が返値を生成する
- **THEN** 返り値は `MangaYamlSchema` を満たす完全な object である（`comic_page` 以下すべてのフィールドを含む）

### Requirement: 改訂プロンプトへの critique 受け渡し

システムは `reviseMangaYaml` の LLM プロンプトに以下を SHALL 含める:

- 元 YAML 全文（原形のまま）
- `EvaluationResult.summary`（総括テキスト）
- `axes.E*.issues[]` の具体的 issue 一覧

これにより改訂モデルは指摘された問題点を踏まえて生成する。

#### Scenario: E3 の構図指摘が改訂に反映される
- **WHEN** `lastEval.axes.E3.issues` に `"Panel 2 の camera_angle がスケール感に見合わない"` が含まれる
- **THEN** `reviseMangaYaml` のプロンプトにこの issue が含まれ、改訂結果は Panel 2 の `camera_angle` を見直す

### Requirement: ループ状態の永続化

システムは改訂ループの各イテレーション完了時に `workflow_runs.iterationsUsed` を更新する step を SHALL 呼び出す。終了時には `status` と `resultYaml` も更新する（`workflow-run-registry` の契約に委譲）。

#### Scenario: 各イテレーションで iterationsUsed が増える
- **WHEN** 改訂ループが 2 回目に突入する
- **THEN** `workflow_runs.iterationsUsed = 1` が DB に反映される

#### Scenario: 最終結果の永続化
- **WHEN** ループが終了する
- **THEN** `workflow_runs.resultYaml = yaml`、`workflow_runs.status = "converged" | "max_iter"` が DB に反映される

