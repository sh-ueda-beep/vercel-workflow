## 1. SYSTEM_PROMPT 拡充

- [x] 1.1 `workflows/manga-generation/steps/generateYaml.ts` の `SYSTEM_PROMPT` 定数を、思考順序 5 ステップ・撮影語彙辞書 13 語彙・典型構成 4 パターン・よくある失敗 9 例を含む内容に書き換える
- [x] 1.2 `npm run typecheck` で構文健全性を確認する

## 2. 動作検証（ユーザー実行）

- [ ] 2.1 ローカル環境で既存サンプルプロンプトにより workflow を 1 件走らせ、生成 yaml が `MangaYamlSchema` を満たすことを確認する
- [ ] 2.2 生成 yaml の `description` が平均 3 文以上、`depth_layers` 3 層がすべて埋まっていることを目視確認する
- [ ] 2.3 `previousPageYaml` を渡す workflow を 1 件走らせ、連続性が保たれることを確認する
- [ ] 2.4 `docs/commic/*.jpg` のうち 1〜2 ページ分の内容をテキストで記述したプロンプトで実行し、得られる yaml が commic/ 水準の密度・演出を持つかを主観評価する
