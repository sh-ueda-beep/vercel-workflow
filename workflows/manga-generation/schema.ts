import { z } from "zod";

export const WRITING_MODES = ["vertical-rl", "horizontal-tb"] as const;
export const COLOR_MODES = ["白黒", "カラー", "2色"] as const;
export const LINE_TYPES = ["speech", "thought", "monologue"] as const;
export const BALLOON_SHAPES = ["丸", "雲", "枠なし"] as const;

export const LineSchema = z.object({
  text: z.string().min(1, "text must not be empty"),
  char_text_position: z.string().min(1),
  type: z.enum(LINE_TYPES),
  balloon_shape: z.enum(BALLOON_SHAPES),
});
export type Line = z.infer<typeof LineSchema>;

export const PanelCharacterSchema = z.object({
  name: z.string().min(1),
  panel_position: z.string().min(1),
  shot: z.string().min(1),
  emotion: z.string().min(1),
  facing: z.string().min(1),
  pose: z.string().min(1),
  camera_proximity: z.string().min(1),
  lines: z.array(LineSchema).optional(),
});
export type PanelCharacter = z.infer<typeof PanelCharacterSchema>;

export const DepthLayersSchema = z.object({
  foreground: z.string().min(1),
  midground: z.string().min(1),
  background: z.string().min(1),
});
export type DepthLayers = z.infer<typeof DepthLayersSchema>;

export const PanelSchema = z.object({
  number: z.number().int().positive(),
  page_position: z.string().min(1),
  description: z.string().min(1),
  camera_angle: z.string().min(1),
  perspective_intensity: z.string().min(1),
  depth_layers: DepthLayersSchema,
  background: z.string().min(1).optional(),
  characters: z.array(PanelCharacterSchema),
  effects: z.array(z.string()),
  lens_and_lighting: z.string().min(1).optional(),
  frame: z.string().min(1),
  scale: z.number().min(0.5).max(2).optional(),
  lines: z.array(LineSchema).optional(),
});
export type Panel = z.infer<typeof PanelSchema>;

export const RowSchema = z.object({
  row: z.number().int().positive(),
  height_ratio: z
    .string()
    .regex(/^\d{1,3}%$/u, "height_ratio must match NN% format"),
  layout_type: z.string().min(1),
  panels: z.array(PanelSchema).min(1),
});
export type Row = z.infer<typeof RowSchema>;

export const CharacterInfoSchema = z.object({
  name: z.string().min(1),
  base_prompt: z.string().min(1),
});
export type CharacterInfo = z.infer<typeof CharacterInfoSchema>;

const ComicPageInnerSchema = z.object({
  language: z.string().min(1),
  style: z.string().min(1),
  "writing-mode": z.enum(WRITING_MODES),
  color_mode: z.enum(COLOR_MODES),
  aspect_ratio: z
    .string()
    .regex(/^\d+(\.\d+)?:\d+(\.\d+)?$/u, "aspect_ratio must match N:N or N:N.N"),
  note: z.string().optional(),
  consistency: z.string().optional(),
  instructions: z.string().min(1),
  character_infos: z.array(CharacterInfoSchema).min(1),
  page_structure: z.array(RowSchema).min(1),
});

export const MangaYamlSchema = z.object({
  comic_page: ComicPageInnerSchema,
});
export type MangaYaml = z.infer<typeof MangaYamlSchema>;
export type ComicPage = z.infer<typeof ComicPageInnerSchema>;

export const PreviousPageSchema = z.object({
  comic_page: z.record(z.string(), z.unknown()),
});
export type PreviousPage = z.infer<typeof PreviousPageSchema>;

export const AXIS_IDS = ["E1", "E2", "E3", "E4", "E5", "E6", "E7"] as const;
export type AxisId = (typeof AXIS_IDS)[number];

export const AxisResultSchema = z.discriminatedUnion("source", [
  z.object({
    source: z.literal("structural"),
    score: z.number().int().min(1).max(5),
    issues: z.array(z.string()),
  }),
  z.object({
    source: z.literal("llm"),
    score: z.number().int().min(1).max(5),
    issues: z.array(z.string()),
  }),
  z.object({
    source: z.literal("skipped"),
    score: z.null(),
    issues: z.array(z.string()),
  }),
]);
export type AxisResult = z.infer<typeof AxisResultSchema>;

export const EvaluationResultSchema = z.object({
  passed: z.boolean(),
  axes: z.object({
    E1: AxisResultSchema,
    E2: AxisResultSchema,
    E3: AxisResultSchema,
    E4: AxisResultSchema,
    E5: AxisResultSchema,
    E6: AxisResultSchema,
    E7: AxisResultSchema,
  }),
  summary: z.string(),
});
export type EvaluationResult = z.infer<typeof EvaluationResultSchema>;

export const AestheticAxisResultSchema = z.object({
  score: z.number().int().min(1).max(5),
  issues: z.array(z.string()),
});
export type AestheticAxisResult = z.infer<typeof AestheticAxisResultSchema>;

export const AestheticEvaluationSchema = z.object({
  E2: AestheticAxisResultSchema.nullable(),
  E3: AestheticAxisResultSchema,
  E4: AestheticAxisResultSchema,
  E7: AestheticAxisResultSchema,
  summary: z.string(),
});
export type AestheticEvaluation = z.infer<typeof AestheticEvaluationSchema>;
