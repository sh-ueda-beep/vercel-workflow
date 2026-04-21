import { generateText, Output } from "ai";
import { FatalError } from "workflow";
import { callBedrock, getPrimaryModel } from "../models";
import {
  MangaYamlSchema,
  type EvaluationResult,
  type MangaYaml,
  type PreviousPage,
} from "../schema";

type ReviseInput = {
  yaml: MangaYaml;
  critique: EvaluationResult;
  previousPage?: PreviousPage;
};

const REVISE_SYSTEM = `あなたは日本漫画の構成ライター兼絵コンテ師です。
直前に生成した MangaYaml とエバリュエータからの critique（評価結果）が渡されます。
critique の指摘事項を反映して、MangaYaml スキーマに準拠した **新しい完全な MangaYaml** を返してください（patch ではなく全面書き換え）。

厳守事項:
- writing-mode は "vertical-rl"
- page_structure の height_ratio 合計は 95〜105%
- キャラ参照は character_infos と整合
- type×balloon_shape の対応（speech:丸, thought:雲, monologue:枠なし）と instructions の禁則を守る
- 指摘事項（issues）を優先的に改善すること`;

export async function reviseMangaYaml(input: ReviseInput): Promise<MangaYaml> {
  "use step";

  const allIssues = [
    ...input.critique.axes.E1.issues.map((i) => `- [E1] ${i}`),
    ...input.critique.axes.E2.issues.map((i) => `- [E2] ${i}`),
    ...input.critique.axes.E3.issues.map((i) => `- [E3] ${i}`),
    ...input.critique.axes.E4.issues.map((i) => `- [E4] ${i}`),
    ...input.critique.axes.E5.issues.map((i) => `- [E5] ${i}`),
    ...input.critique.axes.E6.issues.map((i) => `- [E6] ${i}`),
    ...input.critique.axes.E7.issues.map((i) => `- [E7] ${i}`),
  ];

  const userContent = [
    "【元の MangaYaml】",
    JSON.stringify(input.yaml, null, 2),
    "",
    "【評価総括】",
    input.critique.summary,
    "",
    "【指摘事項】",
    allIssues.length > 0 ? allIssues.join("\n") : "（なし）",
    input.previousPage
      ? `\n\n【前のページ（連続性参照）】\n${JSON.stringify(input.previousPage, null, 2)}`
      : "",
    "",
    "上記を踏まえ、完全な MangaYaml を返してください。",
  ].join("\n");

  const result = await callBedrock(() =>
    generateText({
      model: getPrimaryModel(),
      output: Output.object({ schema: MangaYamlSchema }),
      system: REVISE_SYSTEM,
      prompt: userContent,
    }),
  );

  const parsed = MangaYamlSchema.safeParse(result.output);
  if (!parsed.success) {
    throw new FatalError(
      `reviseMangaYaml: schema validation failed: ${parsed.error.message}`,
    );
  }
  return parsed.data;
}
