import { generateText, Output } from "ai";
import { FatalError } from "workflow";
import { callBedrock, getPrimaryModel } from "../models";
import {
  MangaYamlSchema,
  type MangaYaml,
  type PreviousPage,
} from "../schema";

type GenerateInput = {
  prompt: string;
  previousPage?: PreviousPage;
};

const SYSTEM_PROMPT = `あなたは日本漫画（縦書き右→左読み）の構成ライター兼絵コンテ師です。
ユーザーのプロンプトに沿って、MangaYaml スキーマに従った 1 ページ分の構成を出力してください。

厳守事項:
- writing-mode は必ず "vertical-rl"
- page_structure は 1〜5 の Row から成り、height_ratio の合計は 100% である。
- すべての Panel.characters[].name は character_infos に定義されていること
- セリフの type と balloon_shape は { speech: 丸, thought: 雲, monologue: 枠なし } の対応を守る
- instructions 本文に記載された禁則（例: 「丸吹き出しを使わない」）があればそれに従う`;

export async function generateMangaYaml(input: GenerateInput): Promise<MangaYaml> {
  "use step";

  const userContent = input.previousPage
    ? [
        "【前のページ（連続性参照）】",
        JSON.stringify(input.previousPage, null, 2),
        "",
        "【今回のプロンプト】",
        input.prompt,
        "",
        "前ページとの視覚的・時系列的連続性を保って構成してください。",
      ].join("\n")
    : input.prompt;

  let result;
  try {
    result = await callBedrock(() =>
      generateText({
        model: getPrimaryModel(),
        output: Output.object({ schema: MangaYamlSchema }),
        system: SYSTEM_PROMPT,
        prompt: userContent,
      }),
    );
  } catch (err) {
    if (err instanceof Error && err.name === "AI_NoObjectGeneratedError") {
      const e = err as Error & { text?: string; cause?: unknown };
      const causeMsg =
        e.cause instanceof Error ? e.cause.message : String(e.cause ?? "");
      const rawSnippet = (e.text ?? "").slice(0, 600);
      throw new FatalError(
        `generateMangaYaml: LLM output did not match MangaYamlSchema. cause=${causeMsg} raw=${rawSnippet}`,
      );
    }
    throw err;
  }

  const parsed = MangaYamlSchema.safeParse(result.output);
  if (!parsed.success) {
    throw new FatalError(
      `generateMangaYaml: schema validation failed: ${JSON.stringify(
        parsed.error.issues.slice(0, 20).map((i) => ({
          path: i.path.map(String).join("."),
          message: i.message,
        })),
      )}`,
    );
  }
  return parsed.data;
}
