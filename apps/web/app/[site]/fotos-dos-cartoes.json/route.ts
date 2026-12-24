import { guides } from "@qe/sites";
import { findBundle, getCardPhotos } from "@/lib/data";
import { requireGuide } from "@/lib/site";

/** Fotos depois da capa dos cartões das listas, por slug (`lib/cards.ts`). Estática, revalidada com o destino. */
export function generateStaticParams() {
  return guides.map((g) => ({ site: g.slug }));
}

export async function GET(_req: Request, ctx: { params: Promise<{ site: string }> }) {
  const site = requireGuide((await ctx.params).site);
  if (!(await findBundle(site.destination))?.hasStays) return Response.json({ base: "", photos: {} });
  return Response.json(await getCardPhotos(site.destination));
}
