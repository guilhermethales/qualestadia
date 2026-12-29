import type { Metadata } from "next";
import Link from "next/link";
import { site as siteParam } from "next/root-params";
import { CONTACT_EMAIL, EDITOR, portal, team } from "@qe/sites";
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
  const open = site.kind === "guide" ? await getOpenSections(site.destination) : null;
  const hasRanking = !!open?.ranking;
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
        {site.kind === "guide" && (
          <>
            <h2 id="noticias">Como fazemos as notícias</h2>
            <p>
              Procuramos todo dia o que mudou na cidade para quem vai viajar. O texto é escrito com apoio de inteligência
              artificial, a partir de pelo menos dois sites, e cada data, número e nome passa por uma conferência automática
              contra eles. Sem fato novo, não publicamos. {EDITOR.name} responde pelas notícias; achou um erro, escreva para a
              gente e corrigimos.
            </p>
          </>
        )}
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
        <h2 id="cookies">Cookies e medição de visitas</h2>
        <p>
          Usamos o PostHog para contar visitas e saber quais páginas, filtros e links ajudam. Ele recebe a página aberta, de onde
          você veio, o tipo de aparelho e o endereço IP, sem nome nem e-mail. Sem o seu aceite, contamos a visita sem gravar
          nada no seu aparelho para isso: ao recarregar a página, você conta como uma visita nova.
          {site.googleTagId && (
            <>
              {" "}
              Com o seu aceite, guardamos no navegador um código aleatório do PostHog, para reconhecer que é o mesmo aparelho na
              próxima visita.
            </>
          )}
        </p>
        {site.googleTagId && (
          <p>
            Também com o seu aceite, usamos o Google Analytics. Ele grava cookies (“_ga”) no seu navegador e envia ao Google dados
            da visita, como a página aberta e o tipo de aparelho. Se você recusar, nada é enviado ao Google. Para mudar a escolha,
            use “Preferências de cookies”, no rodapé: ao retirar o aceite, apagamos o código e os cookies.
          </p>
        )}
        <p>Não usamos esses dados para publicidade.</p>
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
