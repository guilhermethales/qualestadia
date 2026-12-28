import { ImageResponse } from "next/og";
import { sites, type Site } from "@qe/sites";
import { buildIco, FAVICON_FILES, faviconSvg, ICO_SIZES } from "@/lib/favicon";
import { requireSite } from "@/lib/site";

export function generateStaticParams() {
  return sites.flatMap((s) => FAVICON_FILES.map((file) => ({ site: s.slug, file })));
}

async function renderPng(site: Site, size: number, rounded = true): Promise<Uint8Array<ArrayBuffer>> {
  const src = `data:image/svg+xml;base64,${Buffer.from(faviconSvg(site, { size, rounded })).toString("base64")}`;
  // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text -- desenhado pelo ImageResponse, não é HTML
  const image = new ImageResponse(<img src={src} width={size} height={size} />, { width: size, height: size });
  return new Uint8Array(await image.arrayBuffer());
}

function respond(body: BodyInit, type: string) {
  return new Response(body, { headers: { "Content-Type": type, "Cache-Control": "public, max-age=86400" } });
}

/** Ícones do site, gerados no build com a cor do tema: destino novo já nasce com o seu. */
export async function GET(_req: Request, ctx: RouteContext<"/[site]/favicon/[file]">) {
  const { site: slug, file } = await ctx.params;
  const site = requireSite(slug);
  switch (file) {
    case "favicon.svg":
      return respond(faviconSvg(site), "image/svg+xml");
    case "apple-touch-icon.png":
      return respond(await renderPng(site, 180, false), "image/png");
    case "favicon.ico":
      return respond(buildIco(await Promise.all(ICO_SIZES.map(async (size) => ({ size, png: await renderPng(site, size) })))), "image/x-icon");
    default:
      return new Response("Não encontrado.", { status: 404 });
  }
}
