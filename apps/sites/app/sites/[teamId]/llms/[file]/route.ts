import { docsLocaleSegment } from "@frontlit/api-contract";
import { getSettings, getSitemap } from "@/lib/api";
import { loadDocsTree } from "@/lib/docs-tree";
import { buildLlmsLocaleTxt } from "@/lib/markdown";

/** `/llms/<locale>.txt`: one language's part of `/llms.txt`. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ teamId: string; file: string }> },
) {
  const { teamId, file } = await params;
  const [entries, settings] = await Promise.all([
    getSitemap(teamId),
    getSettings(teamId),
  ]);
  const listed = settings?.hideFromSearch ? [] : entries;
  const locale = listed.find(
    (e) => e.locale && `${docsLocaleSegment(e.locale)}.txt` === file,
  )?.locale;
  const body =
    locale &&
    buildLlmsLocaleTxt(settings, listed, locale, await loadDocsTree(teamId, locale));
  if (!body) return new Response("Not found", { status: 404 });
  return new Response(body, {
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
}
