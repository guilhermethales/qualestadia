import { notFound } from "next/navigation";
import { getSite, siteOrigin, type GuideSite, type Site } from "@qe/sites";
import { qeEnv } from "./env";

export function requireSite(slug: string): Site {
  const site = getSite(slug);
  if (!site) notFound();
  return site;
}

/** Rotas exclusivas de guia: no portal viram 404. */
export function requireGuide(slug: string): GuideSite {
  const site = requireSite(slug);
  if (site.kind !== "guide") notFound();
  return site;
}

export function originOf(site: Site): string | undefined {
  return siteOrigin(site, qeEnv());
}

/** URL absoluta (canonical, JSON-LD, sitemap). Sem domínio no ambiente → caminho relativo. */
export function absoluteUrl(site: Site, path: string): string {
  const origin = originOf(site);
  return origin ? `${origin}${path}` : path;
}
