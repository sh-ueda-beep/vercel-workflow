import MangaWorkflowStudio from "./_components/MangaWorkflowStudio";

export const dynamic = "force-dynamic";

export default function Home() {
  return (
    <div className="min-h-screen bg-zinc-50 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
      <MangaWorkflowStudio />
    </div>
  );
}
