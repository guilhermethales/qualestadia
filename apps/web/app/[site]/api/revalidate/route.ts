import { revalidateTag } from "next/cache";

/**
 * Chamado pelo worker (F1) depois de publicar: POST {tags: string[]} com Authorization: Bearer REVALIDATE_SECRET.
 * Revalida só as tags afetadas (ADR-0021). `max`: serve o conteúdo antigo enquanto regenera.
 */
export async function POST(req: Request) {
  const secret = process.env.REVALIDATE_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  const body = (await req.json().catch(() => null)) as { tags?: unknown } | null;
  const tags = Array.isArray(body?.tags) ? body.tags.filter((t): t is string => typeof t === "string" && t.length <= 256) : [];
  if (tags.length === 0) return Response.json({ error: "tags vazias" }, { status: 400 });
  for (const tag of tags) revalidateTag(tag, "max");
  return Response.json({ revalidated: tags, at: new Date().toISOString() });
}
