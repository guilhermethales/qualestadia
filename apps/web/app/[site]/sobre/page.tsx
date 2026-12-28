import type { Metadata } from "next";
import Link from "next/link";
import { site as siteParam } from "next/root-params";
import { CONTACT_EMAIL, portal, team } from "@qe/sites";
import { JsonLd, PageHeader } from "@/components/layout";
import { getBundle, getOpenSections } from "@/lib/data";
import { publisherEntity, publisherWithTeam, websiteEntity } from "@/lib/entities";
import { pageMetadata } from "@/lib/metadata";
import { crossSiteUrl, requireSite } from "@/lib/site";

export async function generateMetadata(): Promise<Metadata> {
  const site = requireSite(await siteParam());
  return pageMetadata(site, { title: `Sobre ${site.name}`, description: `Quem publica ${site.name}, como o guia ganha dinheiro, de onde vêm as informações e como falar com a gente.`, path: "/sobre" });
}

export default async function About() {
  const site = requireSite(await siteParam());
  if (site.kind === "guide") await getBundle(site.destination); // guia fora do ar: 404
  const hasRanking = site.kind === "guide" && (await getOpenSections(site.destination)).ranking;
  const portalHome = crossSiteUrl(portal);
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
              {portalHome && after !== undefined ? (
                <>
                  {before}
                  <a href={portalHome}>{portal.name}</a>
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
        <h2 id="quem-faz">Quem faz</h2>
        <ul>
          {team.map((p) => (
            <li key={p.slug} id={p.slug}>
              <strong>{p.name}</strong>, {p.role.toLowerCase()}. {p.bio} <a href={p.linkedin}>LinkedIn de {p.name}</a>
            </li>
          ))}
        </ul>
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
        <h2>Preços e notas</h2>
        <p>
          Quando temos o dado, o guia mostra o preço por noite e a nota de cada hospedagem, sempre com a fonte e o dia da
          coleta. O preço é uma referência: o valor da sua data aparece no Booking ou no Airbnb.{" "}
          {hasRanking ? (
            <>
              Só o <Link href="/ranking">ranking</Link> usa notas e preço para ordenar, pela{" "}
              <Link href="/como-medimos#nota-do-guia">nota do guia</Link>. As outras listas não começam ordenadas por preço
              nem por nota; em algumas, você pode escolher a ordem por nota.
            </>
          ) : (
            <>As listas não começam ordenadas por preço nem por nota.</>
          )}
        </p>
        <h2>O que não publicamos</h2>
        <ul>
          <li>Tempo a pé calculado em linha reta.</li>
          <li>Média das notas de sites diferentes como se fosse uma nota dos hóspedes: a de cada site aparece separada.</li>
          <li>Texto de avaliação de hóspede copiado de outro site.</li>
        </ul>
        {site.googleTagId && (
          <>
            <h2 id="cookies">Cookies</h2>
            <p>
              Com o seu aceite, usamos o Google Analytics para contar visitas e saber quais páginas ajudam. Ele grava cookies
              (“_ga”) no seu navegador e envia ao Google dados da visita, como a página aberta e o tipo de aparelho. Não usamos
              esses dados para publicidade. Se você recusar, nada é enviado ao Google. Para mudar a escolha, use “Preferências
              de cookies”, no rodapé.
            </p>
          </>
        )}
        <h2>Contato</h2>
        <p>
          Encontrou um erro, tem uma hospedagem no guia ou quer falar com a gente? Escreva para{" "}
          <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>. Para corrigir uma informação, mande o link da página e, se
          tiver, a fonte.
        </p>
      </div>
      <JsonLd data={{ "@context": "https://schema.org", "@graph": [publisherWithTeam(site), websiteEntity(site), { "@type": "AboutPage", name: `Sobre ${site.name}`, inLanguage: "pt-BR", about: { "@id": publisherEntity(site)["@id"] } }] }} />
    </div>
  );
}
