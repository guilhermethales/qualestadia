import type { Metadata } from "next";
import Link from "next/link";
import { site as siteParam } from "next/root-params";
import { portal } from "@qe/sites";
import { JsonLd, PageHeader } from "@/components/layout";
import { getBundle } from "@/lib/data";
import { publisherEntity, websiteEntity } from "@/lib/entities";
import { pageMetadata } from "@/lib/metadata";
import { originOf, requireSite } from "@/lib/site";

export async function generateMetadata(): Promise<Metadata> {
  const site = requireSite(await siteParam());
  return pageMetadata(site, { title: `Sobre ${site.name}`, description: `Quem publica ${site.name}, como o guia ganha dinheiro, de onde vêm as informações e o que não publicamos.`, path: "/sobre" });
}

export default async function About() {
  const site = requireSite(await siteParam());
  if (site.kind === "guide") await getBundle(site.destination); // guia fora do ar: 404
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
        <h2>Como o guia ganha dinheiro</h2>
        <p>
          Quando você reserva a partir de um link nosso para o Booking ou o Airbnb, podemos receber uma comissão, sem custo
          extra para você. A comissão não muda a ordem das listas nem o que dizemos sobre cada hospedagem.
        </p>
        <h2>De onde vêm as informações</h2>
        <p>
          Os textos são feitos por pesquisa em fontes públicas, listadas no fim de cada página com o link e o dia da consulta.
          Quando as fontes discordam, mostramos a diferença. O que não dá para confirmar aparece como “a confirmar”.
          {site.kind === "guide" && <> O método completo está em <Link href="/como-medimos">Como medimos</Link>.</>}
        </p>
        <h2>O que não publicamos</h2>
        <ul>
          <li>Preço de diária, porque muda todo dia. Você vê o valor atual no Booking ou no Airbnb.</li>
          <li>Tempo a pé calculado em linha reta.</li>
          <li>Nota ou avaliação copiada de outro site.</li>
        </ul>
      </div>
      <JsonLd data={{ "@context": "https://schema.org", "@graph": [publisherEntity(site), websiteEntity(site), { "@type": "AboutPage", name: `Sobre ${site.name}`, inLanguage: "pt-BR", about: { "@id": publisherEntity(site)["@id"] } }] }} />
    </div>
  );
}
