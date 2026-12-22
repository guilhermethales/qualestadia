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

/**
 * Link para outro site da rede (portal ↔ guia, ADR-0001). `undefined`: o site não tem endereço no ambiente.
 * Staging na Vercel: os hosts de staging (`*.staging.qualestadia.com.br`) ainda não existem (sem domínio),
 * então o link fica no próprio deploy, com `?__site=<slug>`; o proxy troca o site e guarda em cookie.
 * Quando o domínio for registrado e os hosts de staging apontarem para a Vercel, este desvio sai.
 */
export function crossSiteUrl(site: Site, path = "/", env: Record<string, string | undefined> = process.env): string | undefined {
  const vercelHost = env.VERCEL_ENV === "production" ? env.VERCEL_PROJECT_PRODUCTION_URL : (env.VERCEL_BRANCH_URL ?? env.VERCEL_URL);
  if (qeEnv() === "staging" && vercelHost) return `https://${vercelHost}${path}?__site=${site.slug}`;
  const origin = originOf(site);
  return origin ? `${origin}${path}` : undefined;
}

/** URL absoluta (canonical, JSON-LD, sitemap). Sem domínio no ambiente → caminho relativo. */
export function absoluteUrl(site: Site, path: string): string {
  const origin = originOf(site);
  return origin ? `${origin}${path}` : path;
}
