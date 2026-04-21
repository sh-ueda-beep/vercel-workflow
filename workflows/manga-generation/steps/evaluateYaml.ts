import { generateText, Output } from "ai";
import { FatalError } from "workflow";
import { evaluateStructural, structuralPassed } from "../evaluators/structural";
import { callBedrock, getEvaluatorModel } from "../models";
import {
  AestheticEvaluationSchema,
  type AestheticEvaluation,
  type AxisResult,
  type EvaluationResult,
  type MangaYaml,
  type PreviousPage,
} from "../schema";

type EvaluateInput = {
  yaml: MangaYaml;
  previousPage?: PreviousPage;
};

const EVALUATOR_SYSTEM = `あなたは日本漫画のアートディレクター兼編集者として、与えられた MangaYaml を以下 4 軸で評価します。

評価軸:
- E2 前ページ連続性: background・キャラ状態・視覚モチーフ（対角力線・衝撃波など）・時系列の連続性。前ページが未提供なら null。
- E3 構図とカメラアングル: camera_angle と perspective_intensity が感情・スケールに合致しているか、ページ内の camera shift が意図的 pacing に寄与しているか。
- E4 見せ場の配置: instructions 本文の見せ場マーカー（★、「見せ場」「鍵」「心臓」「着地点」など）に対し、height_ratio / layout_type / scale が強調に寄与しているか。
- E7 描写密度のメリハリ: 見せ場コマの description が厚く、つなぎコマが簡潔という緩急があるか。

各軸の score は 1〜5 の整数。issues は指摘事項の配列（0 件なら空配列）。
summary は改訂ステップ向けの総括を日本語で簡潔に。`;

const formatAxis = (
  aesthetic: Pick<AestheticEvaluation, "E3" | "E4" | "E7"> & {
    E2: AestheticEvaluation["E2"];
  },
  axis: "E2" | "E3" | "E4" | "E7",
): AxisResult => {
  if (axis === "E2" && aesthetic.E2 === null) {
    return { source: "skipped", score: null, issues: [] };
  }
  const v = aesthetic[axis];
  if (v === null) {
    return { source: "skipped", score: null, issues: [] };
  }
  return { source: "llm", score: v.score as 1 | 2 | 3 | 4 | 5, issues: v.issues };
};

export async function evaluateMangaYaml(
  input: EvaluateInput,
): Promise<EvaluationResult> {
  "use step";

  const structural = evaluateStructural(input.yaml);
  const e1: AxisResult = { source: "structural", ...structural.E1 };
  const e5: AxisResult = { source: "structural", ...structural.E5 };
  const e6: AxisResult = { source: "structural", ...structural.E6 };

  if (!structuralPassed(structural)) {
    const summary = [
      "構造チェック不合格のため LLM 評価をスキップ:",
      ...structural.E1.issues.map((i) => `- [E1] ${i}`),
      ...structural.E5.issues.map((i) => `- [E5] ${i}`),
      ...structural.E6.issues.map((i) => `- [E6] ${i}`),
    ].join("\n");
    return {
      passed: false,
      axes: {
        E1: e1,
        E2: { source: "skipped", score: null, issues: [] },
        E3: { source: "skipped", score: null, issues: [] },
        E4: { source: "skipped", score: null, issues: [] },
        E5: e5,
        E6: e6,
        E7: { source: "skipped", score: null, issues: [] },
      },
      summary,
    };
  }

  const userContent = [
    input.previousPage
      ? `【前のページ】\n${JSON.stringify(input.previousPage, null, 2)}`
      : "【前のページ】なし（E2 は null で返してください）",
    "",
    "【評価対象ページ】",
    JSON.stringify(input.yaml, null, 2),
  ].join("\n");

  const llmResult = await callBedrock(() =>
    generateText({
      model: getEvaluatorModel(),
      output: Output.object({ schema: AestheticEvaluationSchema }),
      system: EVALUATOR_SYSTEM,
      prompt: userContent,
    }),
  );

  const aesthetic = llmResult.output;
  if (aesthetic.E2 !== null && input.previousPage === undefined) {
    aesthetic.E2 = null;
  }

  const axes = {
    E1: e1,
    E2: formatAxis(aesthetic, "E2"),
    E3: formatAxis(aesthetic, "E3"),
    E4: formatAxis(aesthetic, "E4"),
    E5: e5,
    E6: e6,
    E7: formatAxis(aesthetic, "E7"),
  };

  const structuralOk = structural.E1.score >= 4 && structural.E5.score >= 4 && structural.E6.score >= 4;
  const aestheticOk = ([axes.E2, axes.E3, axes.E4, axes.E7] as AxisResult[]).every(
    (a) => a.source === "skipped" || (a.source === "llm" && a.score !== null && a.score >= 3),
  );

  if (!structuralOk && !aesthetic.summary) {
    throw new FatalError("evaluator returned empty summary");
  }

  return {
    passed: structuralOk && aestheticOk,
    axes,
    summary: aesthetic.summary,
  };
}
