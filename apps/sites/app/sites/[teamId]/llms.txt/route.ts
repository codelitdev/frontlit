import { getSettings, getSitemap } from "@/lib/api";
import { loadDocsTree } from "@/lib/docs-tree";
import { buildLlmsTxt } from "@/lib/markdown";

/** `/llms.txt`: an index of the site's public content for AI agents. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ teamId: string }> },
) {
  const { teamId } = await params;
  const [entries, settings, docs] = await Promise.all([
    getSitemap(teamId),
    getSettings(teamId),
    loadDocsTree(teamId),
  ]);
  return new Response(
    buildLlmsTxt(settings, settings?.hideFromSearch ? [] : entries, docs),
    { headers: { "content-type": "text/plain; charset=utf-8" } },
  );
}
