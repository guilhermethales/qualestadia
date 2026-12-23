import Link from "next/link";
import { ateLugar, SLOPE_LABEL, type Place, type SlopeClass } from "@qe/domain";
import { formatDate } from "@/lib/format";
import { percent, type SurveyRow, type WalkSurvey } from "@/lib/survey";
import { FactTable } from "./editorial";
import { BarTable, Section } from "./guide-home";

/** Levantamento de caminhada: todos os números saem da versão publicada, nenhum do texto. */
export function WalkSurveyReport({ survey: s, place, city }: { survey: WalkSurvey; place: Place; city: string }) {
  const cells = (r: SurveyRow) => [r.measured, `${r.within10} (${percent(r.within10, r.measured)}%)`, r.medianMin === undefined ? "Poucas medidas" : `${r.medianMin} min`];
  const slopes = (["flat", "gentle", "steep"] as SlopeClass[]).map((k) => ({ label: capitalize(SLOPE_LABEL[k]), value: s.slopes[k] }));
  const columns = ["Medidas", "A até 10 min a pé", "Tempo típico"];
  return (
    <>
      <Section id="numeros" title={`Tempo a pé ${ateLugar(place)}`}>
        <div className="grid gap-4 md:grid-cols-2">
          <BarTable title="Por faixa de tempo" note={`${s.measured} ${s.kinds}`} unit="Hospedagens" bars={s.bands} />
          <BarTable title="Subida do caminho" note={`Só as ${s.within10} que ficam a até 10 minutos`} unit="Hospedagens" bars={slopes} />
        </div>
      </Section>
      <Section id="regioes" title="Por região" intro="Tempo típico é a mediana: metade das hospedagens medidas da região leva menos, metade leva mais.">
        <FactTable
          caption={`Caminhada por região de ${city}`}
          minWidth="560px"
          columns={["Região", ...columns]}
          rows={s.regions.map((r) => ({ key: r.slug, head: <Link href={`/regioes/${r.slug}`} className="underline">{r.name}</Link>, cells: cells(r) }))}
        />
      </Section>
      {s.places.length > 1 && (
        <Section id="distancias" title="E até os outros pontos da cidade?" intro="As mesmas hospedagens, medidas até cada ponto de referência.">
          <FactTable caption={`Caminhada até os pontos de ${city}`} minWidth="560px" columns={["Ponto", ...columns]} rows={s.places.map((r) => ({ key: r.slug, head: r.name, cells: cells(r) }))} />
        </Section>
      )}
      <Section id="dados" title="Como a conta foi feita">
        <ul className="max-w-3xl list-disc space-y-1 pl-5">
          <li>O guia tem {s.eligible} {s.kinds} em {city}. {s.measured} têm localização exata e entraram na conta. As outras ficaram de fora, e não foram contadas como longe.</li>
          <li>A rota segue as ruas do OpenStreetMap, da porta da hospedagem até o ponto, a 4,5 km/h.{s.measuredAt && <> A medição mais recente é de <time dateTime={s.measuredAt.slice(0, 10)}>{formatDate(s.measuredAt)}</time>.</>}</li>
          <li>Não é um censo: o resultado vale para as hospedagens medidas, e não para todas as que existem na cidade.</li>
          <li>Os números mudam quando uma hospedagem entra ou sai do guia. Veja <Link href="/como-medimos" className="underline">como medimos</Link>.</li>
        </ul>
        <p className="max-w-3xl">Pode citar estes números com o link para esta página e o crédito ao OpenStreetMap, de onde vêm as ruas.</p>
      </Section>
    </>
  );
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
