This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Manga Generation Workflow

漫画生成パイプライン（YAML 生成 → 別モデル評価 → 改訂）を Vercel Workflow SDK + AI SDK (Bedrock) で実装しています。
クライアントはワークフロー起動時に `runId` を即座に受け取り、別エンドポイントの SSE で進捗を購読するバックグラウンド実行モデルです。

### ローカルセットアップ

1. 依存インストール:
   ```bash
   npm install
   ```
2. ローカル Postgres を起動（Docker Compose）:
   ```bash
   docker compose up -d
   ```
3. `.env.local` を作成し、`.env.example` を参照して AWS 認証情報と Bedrock モデル ID を設定。
4. DB マイグレーション適用:
   ```bash
   npm run db:migrate
   ```
5. 開発サーバ起動:
   ```bash
   npm run dev
   ```
6. ワークフローの観測ダッシュボードを開く（任意）:
   ```bash
   npm run workflow:web
   ```

### 動作確認

ワークフローを起動:
```bash
curl -X POST --json '{"prompt":"外縁地区を歩く3人の異様な光景のページを作って"}' \
  http://localhost:3000/api/manga-workflows
```
返却された `eventsUrl` を `curl` で開くと SSE で進捗が流れ、`resultUrl` で最終 YAML が取得できる。

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
