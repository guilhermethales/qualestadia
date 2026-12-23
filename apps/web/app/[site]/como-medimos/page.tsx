import type { Metadata } from "next";
import { site as siteParam } from "next/root-params";
import { Breadcrumbs, PageHeader } from "@/components/layout";
import { getBundle } from "@/lib/data";
import { pageMetadata } from "@/lib/metadata";
import { requireGuide } from "@/lib/site";

export async function generateMetadata(): Promise<Metadata> {
  const site = requireGuide(await siteParam());
  return pageMetadata(site, { title: "Como medimos e pesquisamos", description: "Como calculamos o tempo a pé, classificamos ladeiras, conferimos passeios e clima e o que fazemos quando as fontes discordam.", path: "/como-medimos" });
}

export default async function HowWeMeasure() {
  const site = requireGuide(await siteParam());
  const { config } = await getBundle(site.destination);
  const s = config.slope;
  return (
    <div className="space-y-6">
      <PageHeader title="Como medimos e pesquisamos">
        <Breadcrumbs items={[{ href: "/", label: config.name }, { label: "Como medimos" }]} />
      </PageHeader>
      <div className="qe-prose">
        <h2>Caminhada</h2>
        <p>
          O tempo a pé é calculado pelo trajeto nas ruas, não em linha reta, da porta da hospedagem até o ponto de
          referência, a 4,5 km/h. Usamos rotas do OpenStreetMap com elevação (openrouteservice). Quando conferimos no
          local, a medição manual substitui a calculada.
        </p>
        <p>
          A distância em linha reta serve só para pré-selecionar resultados e nunca aparece como tempo de caminhada.
        </p>
        <h2>Ladeiras</h2>
        <ul>
          <li>Plano: inclinação máxima até {s.flatMaxPct}%.</li>
          <li>Ladeira leve: até {s.gentleMaxPct}%.</li>
          <li>Ladeira forte: acima de {s.gentleMaxPct}%.</li>
        </ul>
        <h2>Estrutura e quartos</h2>
        <p>
          Cada fato publicado tem uma evidência (site oficial, confirmação da hospedagem ou visita) e uma data. Quando
          não sabemos, dizemos “não informado”, nunca “não”. “Só no quarto Luxo” só aparece quando confirmamos todas as
          outras categorias.
        </p>
        <h2>Passeios, comparações e como chegar</h2>
        <p>
          São textos de pesquisa, não relatos de visita. Cada passeio e cada rota sai de pelo menos duas fontes, com
          preferência para a oficial: o museu, a ferrovia, o órgão do parque, a prefeitura.
        </p>
        <ul>
          <li>As fontes ficam no fim da página, com o link e o dia da consulta.</li>
          <li>Se elas discordam, mostramos o que cada uma diz em vez de escolher em silêncio.</li>
          <li>Horário, acesso e rota são conferidos de novo depois de 180 dias, no máximo.</li>
          <li>O tempo a pé entre dois passeios segue a rota do OpenStreetMap, a 4,5 km/h, sem contar paradas.</li>
        </ul>
        <h2>Clima, movimento e diárias</h2>
        <p>
          Chuva e temperatura são médias de 30 anos de estações do INMET, com o nome da estação e a distância até a cidade.
          Movimento e tendência das diárias são a nossa leitura de feriados, eventos e das fontes citadas, não uma medição.
        </p>
        <h2>Preço</h2>
        <p>
          Coletamos preços do Booking e do Airbnb em datas variadas. A lista mostra o menor preço por noite de fim de semana
          que encontramos, com a fonte, a ocupação e o dia da coleta. É uma referência, não uma oferta: o valor da sua data
          aparece no Booking ou no Airbnb. Sem coleta suficiente, a hospedagem fica sem preço.
        </p>
        <h2>Fontes e créditos</h2>
        <p>
          Cadastur (Ministério do Turismo) e © colaboradores do OpenStreetMap, sob a licença ODbL. Rotas: ©
          openrouteservice.org by HeiGIT.
        </p>
      </div>
    </div>
  );
}
