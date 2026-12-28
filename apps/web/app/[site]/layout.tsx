import type { Metadata } from "next";
import { DM_Sans, Newsreader } from "next/font/google";
import { site as siteParam } from "next/root-params";
import { catalogSource } from "@qe/catalog";
import { sites } from "@qe/sites";
import { AnalyticsInit } from "@/components/analytics";
import { CookieConsent } from "@/components/cookie-consent";
import { DemoBanner, SiteFooter, SiteHeader } from "@/components/layout";
import { findBundle } from "@/lib/data";
import { qeEnv } from "@/lib/env";
import { originOf, requireSite } from "@/lib/site";
import "../globals.css";

const dmSans = DM_Sans({ variable: "--font-dm-sans", subsets: ["latin"] });
// Texto em DM Sans; títulos em Newsreader, sem o eixo de tamanho óptico, que mais que dobra o arquivo (ADR-0030).
const newsreader = Newsreader({ variable: "--font-newsreader", subsets: ["latin"] });

export function generateStaticParams() {
  return sites.map((s) => ({ site: s.slug }));
}

export async function generateMetadata(): Promise<Metadata> {
  const site = requireSite(await siteParam());
  const origin = originOf(site);
  return {
    metadataBase: origin ? new URL(origin) : undefined,
    title: { default: site.name, template: `%s · ${site.name}` },
    description: site.tagline,
    icons: {
      icon: [
        { url: "/favicon.ico", sizes: "16x16 32x32 48x48" },
        { url: "/favicon.svg", type: "image/svg+xml", sizes: "any" },
      ],
      apple: { url: "/apple-touch-icon.png", sizes: "180x180" },
    },
    // Foto grande nos resultados: o Discover e o Google Notícias pedem.
    robots: qeEnv() === "production" ? { "max-image-preview": "large" } : { index: false, follow: false },
  };
}

export default async function SiteLayout({ children }: LayoutProps<"/[site]">) {
  const site = requireSite(await siteParam());
  // Guia fora do ar (sem versão publicada nem conteúdo): o layout renderiza e a página responde 404 (getBundle).
  const bundle = site.kind === "guide" ? await findBundle(site.destination) : null;
  // Aviso de dados fictícios: no guia, segue a versão no ar; no portal, o modo do catálogo (JSON = demo).
  const showDemo = site.kind === "guide" ? !!bundle?.isDemo : catalogSource() === "json";
  const t = site.theme;
  const vars = {
    "--qe-accent": t.accent,
    "--qe-accent-ink": t.accentInk,
    "--qe-accent-soft": t.accentSoft,
    "--qe-surface": t.surface,
    "--qe-paper": t.paper,
    "--qe-ink": t.ink,
    "--qe-muted": t.muted,
    "--qe-border": t.border,
    "--qe-brand": t.brand,
  } as React.CSSProperties;
  return (
    <html lang="pt-BR" className={`${dmSans.variable} ${newsreader.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col font-sans" style={vars}>
        <AnalyticsInit site={site.slug} destination={site.kind === "guide" ? site.destination : undefined} />
        <DemoBanner show={showDemo} />
        <SiteHeader site={site} live={bundle !== null} />
        <main className="mx-auto w-full max-w-6xl flex-1 px-5 py-8">{children}</main>
        <SiteFooter site={site} usesOsm={site.kind === "guide"} />
        {site.googleTagId && <CookieConsent tagId={qeEnv() === "production" ? site.googleTagId : undefined} />}
      </body>
    </html>
  );
}
