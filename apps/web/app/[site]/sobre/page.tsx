import type { Metadata } from "next";
import { site as siteParam } from "next/root-params";
import { portal } from "@qe/sites";
import { PageHeader } from "@/components/layout";
import { getBundle } from "@/lib/data";
import { originOf, requireSite } from "@/lib/site";

export const metadata: Metadata = { title: "Sobre", alternates: { canonical: "/sobre" } };

export default async function About() {
  const site = requireSite(await siteParam());
  if (site.kind === "guide") await getBundle(site.destination); // guia sem versão publicada: 404
  const portalOrigin = originOf(portal);
  // Selo com link só aqui e em /outros-destinos — o rodapé fica sem link (ADR-0001).
  const [before, after] = site.kind === "guide" ? site.endorsement.split(portal.name) : [];
  return (
    <div className="space-y-6">
      <PageHeader title={`Sobre ${site.name}`} intro={site.tagline} />
      <div className="qe-prose">
        <p>
          {site.kind === "guide" && (
            <>
              {site.name} é{" "}
              {portalOrigin && after !== undefined ? (
                <>
                  {before}
                  <a href={`${portalOrigin}/`}>{portal.name}</a>
                  {after}
                </>
              ) : (
                site.endorsement
              )}
              .{" "}
            </>
          )}
          Somos um guia independente: escolhemos e
          descrevemos hospedagens com dados verificáveis e texto próprio. Destaques pagos aparecem sempre como
          “Patrocinado” e não mudam a ordem das seleções.
        </p>
      </div>
    </div>
  );
}
