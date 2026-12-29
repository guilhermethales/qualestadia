import type { Metadata } from "next";
import { site as siteParam } from "next/root-params";
import { Breadcrumbs, PageHeader } from "@/components/layout";
import { getBundle, listProperties } from "@/lib/data";
import { guideWeights } from "@/lib/guide-score";
import { pageMetadata } from "@/lib/metadata";
import { requireGuide } from "@/lib/site";

export async function generateMetadata(): Promise<Metadata> {
  const site = requireGuide(await siteParam());
  const { beach } = await getBundle(site.destination);
  return pageMetadata(site, { title: "Como medimos e pesquisamos", description: beach ? "Como sabemos a praia mais próxima de cada hospedagem, conferimos passeios e clima e o que fazemos quando as fontes discordam." : "Como calculamos o tempo a pé, classificamos ladeiras, conferimos passeios e clima e o que fazemos quando as fontes discordam.", path: "/como-medimos" });
}

export default async function HowWeMeasure() {
  const site = requireGuide(await siteParam());
  const { config, isDemo, beach } = await getBundle(site.destination);
  // A demonstração pode ter uma ficha com descrição antes de o destino abrir a publicação.
  const showDescriptions = config.description?.publish || (isDemo && (await listProperties(site.destination)).some((p) => p.description));
  const s = config.slope;
  return (
    <div className="space-y-6">
      <PageHeader title="Como medimos e pesquisamos">
        <Breadcrumbs items={[{ href: "/", label: config.name }, { label: "Como medimos" }]} />
      </PageHeader>
      <div className="qe-prose">
        {beach ? <BeachMethod /> : <>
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
        </>}
        <h2>Estrutura e quartos</h2>
        <p>
          Cada fato publicado tem uma evidência (site oficial, confirmação da hospedagem ou visita) e uma data. Quando
          não sabemos, dizemos “não informado”, nunca “não”. “Só no quarto Luxo” só aparece quando confirmamos todas as
          outras categorias.
        </p>
        {showDescriptions && (
          <>
            <h2 id="descricao" className="scroll-mt-6">Descrição das hospedagens</h2>
            <p>As descrições se baseiam nos anúncios das hospedagens no Booking e no Airbnb.</p>
          </>
        )}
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
        {config.googleReviews && (
          <>
            <h2 id="avaliacoes">Avaliações dos hóspedes</h2>
            <p>
              As notas do Booking, do Airbnb e do Google Maps aparecem lado a lado, cada uma na sua escala, com o número de
              avaliações e o dia da leitura. A do Google Maps é relida a cada 15 dias. Procuramos lá as hospedagens
              que estão no Booking e as pousadas do Airbnb com nome próprio; nem todas têm página no Maps.
            </p>
            <p>
              O resumo considera até 100 comentários recentes do Google Maps. Um ponto só entra quando
              pelo menos 3 pessoas falam dele. Uma conferência automática recusa resumo
              com preço, distância, nota ou trecho copiado. Com poucos comentários, não há resumo.
            </p>
          </>
        )}
        {config.guideScore && (
          <>
            <h2 id="nota-do-guia">Nota do guia</h2>
            <p>
              A nota compara cada hospedagem com as outras de {config.name}, e não com um padrão nacional. Vai de 5 a 10, e 7,5 é
              o meio da cidade. Pousadas, hotéis e hostels se comparam entre si; casas e chalés, também.
            </p>
            <ul>
              {guideWeights(config.guideScore).map((w) => (
                <li key={w.label}>{w.label}: {w.weight}%.</li>
              ))}
            </ul>
            <p>
              Nas comodidades, o peso segue a cidade: não informar uma piscina onde 90% têm custa muito mais do que onde 10%
              têm. No custo-benefício, comparamos a posição em qualidade com a posição em preço. Quando falta um dado, ele sai
              da conta e o peso vai para os outros; com menos da metade do peso, não há nota. Pagamento não muda a nota. Ela
              define a ordem do ranking e não muda a ordem das outras listas.
            </p>
          </>
        )}
        <h2>Preço</h2>
        <p>
          Coletamos preços do Booking e do Airbnb em datas variadas. A lista mostra o menor preço por noite de fim de semana
          que encontramos, com a fonte, a ocupação e o dia da coleta. É uma referência, não uma oferta: o valor da sua data
          aparece no Booking ou no Airbnb. Sem coleta suficiente, a hospedagem fica sem preço.
        </p>
        <h2>Fontes e créditos</h2>
        <p>
          © colaboradores do OpenStreetMap, sob a licença ODbL. Rotas: ©
          openrouteservice.org by HeiGIT.
        </p>
      </div>
    </div>
  );
}

/** Destino sem âncora a pé (ADR-0047): no lugar de caminhada e ladeiras. */
function BeachMethod() {
  return (
    <>
      <h2 id="praia" className="scroll-mt-6">Como sabemos a praia</h2>
      <p>
        Cada hospedagem aparece com a praia mais próxima dela. Comparamos o ponto do anúncio com o ponto de cada praia no
        OpenStreetMap, em linha reta. Isso não quer dizer pé na areia nem acesso direto: em muitos trechos, o caminho até a
        areia é por estrada de terra ou por um acesso mais adiante.
      </p>
      <ul>
        <li>A mais de 1,5 km da linha das praias, mostramos também a distância aproximada, em linha reta. Pela estrada é mais.</li>
        <li>O Booking mostra o ponto da hospedagem. O Airbnb mostra o endereço exato só depois da reserva: nesse caso, usamos o ponto aproximado e avisamos na ficha.</li>
        <li>Perto da divisa entre duas praias ou da foz de um rio, a praia pode ser a vizinha. Se isso for decisivo, confirme com quem hospeda.</li>
        <li>Ainda não medimos o tempo até a areia. Quando medirmos, será pelo caminho, não em linha reta.</li>
      </ul>
    </>
  );
}
