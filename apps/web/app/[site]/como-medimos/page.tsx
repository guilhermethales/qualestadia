import type { Metadata } from "next";
import { site as siteParam } from "next/root-params";
import { Breadcrumbs, PageHeader } from "@/components/layout";
import { getBundle } from "@/lib/data";
import { requireGuide } from "@/lib/site";

export const metadata: Metadata = { title: "Como medimos", alternates: { canonical: "/como-medimos" } };

export default async function HowWeMeasure() {
  const site = requireGuide(await siteParam());
  const { config } = await getBundle(site.destination);
  const s = config.slope;
  return (
    <div className="space-y-6">
      <PageHeader title="Como medimos">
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
        <h2>Preço</h2>
        <p>Por enquanto não exibimos preço: você consulta preço e disponibilidade no parceiro ou com a hospedagem.</p>
        <h2>Fontes e créditos</h2>
        <p>
          Cadastur (Ministério do Turismo) e © colaboradores do OpenStreetMap, sob a licença ODbL. Rotas: ©
          openrouteservice.org by HeiGIT.
        </p>
      </div>
    </div>
  );
}
