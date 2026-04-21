import {
  BALLOON_SHAPES,
  LINE_TYPES,
  type Line,
  type MangaYaml,
  type Panel,
} from "../schema";

export type StructuralAxisResult = {
  score: 1 | 2 | 3 | 4 | 5;
  issues: string[];
};

export type StructuralResult = {
  E1: StructuralAxisResult;
  E5: StructuralAxisResult;
  E6: StructuralAxisResult;
};

const clampScore = (n: number): 1 | 2 | 3 | 4 | 5 => {
  const v = Math.max(1, Math.min(5, Math.round(n)));
  return v as 1 | 2 | 3 | 4 | 5;
};

const sideOfPosition = (pos: string): "right" | "left" | "unknown" => {
  if (/right/iu.test(pos)) return "right";
  if (/left/iu.test(pos)) return "left";
  return "unknown";
};

const evaluateE1 = (yaml: MangaYaml): StructuralAxisResult => {
  const issues: string[] = [];
  let score = 5;

  const rows = yaml.comic_page.page_structure;
  const rowNumbers = rows.map((r) => r.row);
  const sortedRowNumbers = [...rowNumbers].sort((a, b) => a - b);
  if (rowNumbers.join(",") !== sortedRowNumbers.join(",")) {
    issues.push("Row の配列順が row 値の昇順でない");
    score -= 1;
  }
  for (let i = 0; i < sortedRowNumbers.length; i++) {
    if (sortedRowNumbers[i] !== i + 1) {
      issues.push(`row 番号が連番でない: 期待 ${i + 1}, 実際 ${sortedRowNumbers[i]}`);
      score -= 1;
      break;
    }
  }

  const heightSum = rows.reduce((acc, r) => {
    const pct = Number(r.height_ratio.replace("%", ""));
    return acc + pct;
  }, 0);
  if (heightSum < 95 || heightSum > 105) {
    issues.push(`height_ratio 合計が 95〜105% の範囲外: ${heightSum}%`);
    score -= 1;
  }

  const allPanels: Panel[] = rows.flatMap((r) => r.panels);
  const numbers = allPanels.map((p) => p.number);
  const expectedSeq = numbers
    .slice()
    .sort((a, b) => a - b)
    .join(",");
  if (numbers.join(",") !== expectedSeq) {
    issues.push("Panel number が Row を跨いで昇順連番でない");
    score -= 1;
  }
  for (let i = 0; i < numbers.length; i++) {
    if (numbers[i] !== i + 1) {
      issues.push(`Panel number が 1 始まりの連番でない: 期待 ${i + 1}, 実際 ${numbers[i]}`);
      score -= 1;
      break;
    }
  }

  for (const row of rows) {
    if (row.panels.length < 2) continue;
    const sidedPanels = row.panels
      .map((p) => ({ number: p.number, side: sideOfPosition(p.page_position) }))
      .filter((p) => p.side !== "unknown");
    for (let i = 1; i < sidedPanels.length; i++) {
      const prev = sidedPanels[i - 1];
      const curr = sidedPanels[i];
      if (prev.side === "left" && curr.side === "right") {
        issues.push(
          `Row ${row.row}: number 昇順と page_position の左右配置が矛盾 (#${prev.number} left → #${curr.number} right)`,
        );
        score -= 1;
        break;
      }
    }
  }

  const rankPosition = (pos: string): number => {
    let v = 0;
    if (/top/iu.test(pos)) v -= 2;
    if (/bottom/iu.test(pos)) v += 2;
    if (/right/iu.test(pos)) v -= 1;
    if (/left/iu.test(pos)) v += 1;
    return v;
  };
  const checkLineOrder = (lines: Line[] | undefined, ctx: string) => {
    if (!lines || lines.length < 2) return;
    for (let i = 1; i < lines.length; i++) {
      const prev = rankPosition(lines[i - 1].char_text_position);
      const curr = rankPosition(lines[i].char_text_position);
      if (curr < prev) {
        issues.push(`${ctx}: Line 読み順逆転 (${lines[i - 1].char_text_position} → ${lines[i].char_text_position})`);
        score -= 1;
        return;
      }
    }
  };
  for (const panel of allPanels) {
    checkLineOrder(panel.lines, `Panel ${panel.number} 直下 lines`);
    for (const ch of panel.characters) {
      checkLineOrder(ch.lines, `Panel ${panel.number} / キャラ ${ch.name}`);
    }
  }

  return { score: clampScore(score), issues };
};

const evaluateE5 = (yaml: MangaYaml): StructuralAxisResult => {
  const issues: string[] = [];
  let score = 5;

  const defined = new Set(yaml.comic_page.character_infos.map((c) => c.name));
  for (const row of yaml.comic_page.page_structure) {
    for (const panel of row.panels) {
      const seen = new Set<string>();
      for (const ch of panel.characters) {
        if (!defined.has(ch.name)) {
          issues.push(`未定義キャラ参照: ${ch.name} (Panel ${panel.number})`);
          score -= 2;
        }
        if (seen.has(ch.name)) {
          issues.push(`Panel ${panel.number} でキャラ重複: ${ch.name}`);
          score -= 1;
        }
        seen.add(ch.name);
      }
    }
  }

  return { score: clampScore(score), issues };
};

const DEFAULT_PAIRING: Record<(typeof LINE_TYPES)[number], (typeof BALLOON_SHAPES)[number][]> = {
  speech: ["丸"],
  thought: ["雲", "枠なし"],
  monologue: ["枠なし", "雲"],
};

const evaluateE6 = (yaml: MangaYaml): StructuralAxisResult => {
  const issues: string[] = [];
  let score = 5;

  const allLines: { line: Line; ctx: string }[] = [];
  for (const row of yaml.comic_page.page_structure) {
    for (const panel of row.panels) {
      for (const l of panel.lines ?? []) {
        allLines.push({ line: l, ctx: `Panel ${panel.number} 直下` });
      }
      for (const ch of panel.characters) {
        for (const l of ch.lines ?? []) {
          allLines.push({ line: l, ctx: `Panel ${panel.number} / ${ch.name}` });
        }
      }
    }
  }

  for (const { line, ctx } of allLines) {
    const allowed = DEFAULT_PAIRING[line.type];
    if (!allowed.includes(line.balloon_shape)) {
      issues.push(`${ctx}: type=${line.type} と balloon_shape=${line.balloon_shape} の対応が推奨外`);
      score -= 1;
    }
  }

  const instructions = yaml.comic_page.instructions ?? "";
  const banMaruForSpeech = /丸吹き出し[^\n]*使わない/u.test(instructions);
  const onlyCloudOrNoframe = /(雲型(?:または枠なし)?|雲型|枠なし)(のみ|だけ)/u.test(instructions);

  if (banMaruForSpeech) {
    const violations = allLines.filter((x) => x.line.balloon_shape === "丸");
    if (violations.length > 0) {
      issues.push(
        `instructions 禁則違反: 「丸吹き出し使わない」指示下で丸を ${violations.length} 件使用`,
      );
      score -= 2;
    }
  }
  if (onlyCloudOrNoframe) {
    const violations = allLines.filter(
      (x) => x.line.balloon_shape !== "雲" && x.line.balloon_shape !== "枠なし",
    );
    if (violations.length > 0) {
      issues.push(
        `instructions 禁則違反: 「雲型/枠なしのみ」指示下で他形状を ${violations.length} 件使用`,
      );
      score -= 2;
    }
  }

  return { score: clampScore(score), issues };
};

export const evaluateStructural = (yaml: MangaYaml): StructuralResult => ({
  E1: evaluateE1(yaml),
  E5: evaluateE5(yaml),
  E6: evaluateE6(yaml),
});

export const structuralPassed = (result: StructuralResult): boolean =>
  result.E1.score >= 4 && result.E5.score >= 4 && result.E6.score >= 4;
