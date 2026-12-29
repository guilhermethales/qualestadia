import { type PageType, type PriceRange, type Property, rangeStays, type StayPrice } from "@qe/domain";
import { formatBRL, formatDay, kindLabel, plural } from "@/lib/format";
import { bandText, collectedDay, levelOf, levelText, occupancyLabel, SOURCE_NAME, splitUnitRanges, TAXES_TEXT } from "@/lib/listing-facts";
import { comparePrice, gapText, typicalPrice, type PriceBenchmark, type PriceComparison } from "@/lib/price-comparison";
import { OutboundLink } from "./analytics";

/**
 * "Quanto custa" da ficha (ADR-0027): a faixa de cada anúncio, o preço por data coletada e a comparação com
 * a cidade (`neighbor`: a hospedagem é de região vizinha e não fica nela). Um bloco por anúncio, nunca junta Booking e Airbnb. Os gráficos são HTML, com o valor escrito
 * em cada barra: buscador, IA e leitor de tela leem o mesmo que o desenho mostra.
 */

const KIND_TITLE = { weekend: "Fim de semana", weekday: "Dia de semana" } as const;
const KIND_WHEN = { weekend: "no fim de semana", weekday: "em dia de semana" } as const;
const KIND_PLURAL: Record<string, string> = { Pousada: "Pousadas", Hotel: "Hotéis", "Chalé": "Chalés", Hostel: "Hostels", "Casa inteira": "Casas inteiras", "Quarto privativo": "Quartos privativos" };
const WEEKDAY = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];

/** Altura das colunas, em px. */
const COLUMN_H = 112;

export function PriceSection({ property, benchmarks, destinationName, neighbor, regionName, pageType }: { property: Property; benchmarks: Record<string, PriceBenchmark>; destinationName: string; neighbor: boolean; regionName?: string; pageType: PageType }) {
  const { main, units } = splitUnitRanges(property);
  if (!main.length && !units.length) return null;
  const block = ({ range, part, unit }: (typeof main)[number]) => (
    <PriceBlock key={`${range.linkId}|${range.adults}|${range.children}`} property={property} range={range} part={part} unit={unit} benchmarks={benchmarks} destinationName={destinationName} neighbor={neighbor} regionName={regionName} pageType={pageType} />
  );
  return (
    <section id="quanto-custa" className="scroll-mt-6 space-y-3">
      <h2 className="font-serif text-2xl font-semibold">Quanto custa uma noite?</h2>
      {main.map(block)}
      {units.length > 0 && (
        <details>
          <summary className="cursor-pointer py-2 font-semibold underline">Preço de cada unidade</summary>
          <div className="space-y-3">{units.map(block)}</div>
        </details>
      )}
    </section>
  );
}

function PriceBlock({ property, range: r, part, unit, benchmarks, destinationName, neighbor, regionName, pageType }: { property: Property; range: PriceRange; part?: string; unit?: string; benchmarks: Record<string, PriceBenchmark>; destinationName: string; neighbor: boolean; regionName?: string; pageType: PageType }) {
  const source = SOURCE_NAME[r.channel];
  const [from, to] = [collectedDay(r.collected.from), collectedDay(r.collected.to)];
  const level = levelOf(property, r);
  const weekend = typicalPrice(property, r, "weekend");
  const weekday = typicalPrice(property, r, "weekday");
  const main = r.weekend ? "weekend" : "weekday";
  const comparison = comparePrice(property, r, main, benchmarks, neighbor);
  const stays = rangeStays(property, r);
  return (
    <div className="space-y-6 rounded-xl border border-line bg-paper p-5">
      <div className="space-y-1">
        <h3 className="font-semibold">
          No {source}
          {part && `, ${part}`}, para {occupancyLabel(r)}
        </h3>
        <p>{summaryText(unit ? `${property.name.trim()} (${unit})` : property.name.trim(), r, comparison, destinationName, source)}</p>
      </div>

      <dl className="grid gap-3 sm:grid-cols-2">
        {(["weekend", "weekday"] as const).map((kind) => {
          const b = r[kind];
          if (!b) return null;
          return (
            <div key={kind} className={`rounded-lg p-4 ${kind === main ? "bg-accent-soft" : "border border-line"}`}>
              <dt className="text-sm text-muted">{KIND_TITLE[kind]}{kind === "weekend" ? " (sex a dom)" : " (dom a qui)"}</dt>
              <dd>
                <span className="block text-2xl font-semibold text-ink">{bandText(b)}</span>
                <span className="block text-sm text-muted">por noite, em {plural(b.samples, "data", "datas")}</span>
                {kind === "weekday" && weekend !== undefined && weekday !== undefined && weekend !== weekday && (
                  <span className="mt-1 block text-sm font-medium">{gapText(weekday, weekend)} do fim de semana</span>
                )}
                {kind === "weekend" && level && <span className="mt-1 block text-sm font-medium">{levelText(level, destinationName, neighbor)}</span>}
              </dd>
            </div>
          );
        })}
      </dl>

      {comparison && <GroupBars c={comparison} own={unit ?? "Esta hospedagem"} property={property} destinationName={destinationName} regionName={regionName} />}
      {comparison && <Distribution c={comparison} destinationName={destinationName} neighbor={neighbor} />}
      <DateColumns stays={stays} />

      <div className="space-y-3">
        <OutboundLink href={`/ir/${r.linkId}?p=${pageType}&pos=price`} className="block rounded-lg bg-accent px-4 py-3 text-center font-medium text-accent-ink">
          Ver preço para as suas datas no {source}
        </OutboundLink>
        <p className="text-xs text-muted">
          {plural(r.samples, "estadia", "estadias")} de 2 noites, de {formatDay(r.stays.from)} a {formatDay(r.stays.to)}, {r.samples === 1 ? "coletada" : "coletadas"} no {source} {from === to ? `em ${to}` : `de ${from} a ${to}`}. {TAXES_TEXT[r.taxesIncluded]}. O preço muda com a data: confira antes de reservar.
          {comparison && ` Comparação só com anúncios do ${source}, para ${occupancyLabel(r)}. O valor típico é a mediana: metade das datas ou dos anúncios custa menos, metade custa mais.`}
        </p>
      </div>
    </div>
  );
}

/** A resposta em texto corrido, com fonte, ocupação e data: o trecho que uma IA consegue citar sozinho. */
function summaryText(name: string, r: PriceRange, c: PriceComparison | undefined, city: string, source: string): string {
  const parts = (["weekend", "weekday"] as const).flatMap((k) => (r[k] ? [`${KIND_WHEN[k]}, ${bandText(r[k])}`] : []));
  const price = `Uma noite em ${name} para ${occupancyLabel(r)} custa, ${parts.join("; ")}, no ${source}.`;
  if (!c) return price;
  return `${price} O valor típico dela ${KIND_WHEN[c.kind]} é ${formatBRL(c.own)}, e o de ${city} é ${formatBRL(c.city.median)}.`;
}

function ChartTitle({ title, note }: { title: string; note: string }) {
  return (
    <figcaption className="mb-3">
      <span className="block font-semibold">{title}</span>
      <span className="block text-sm text-muted">{note}</span>
    </figcaption>
  );
}

function GroupBars({ c, own, property, destinationName, regionName }: { c: PriceComparison; own: string; property: Property; destinationName: string; regionName?: string }) {
  const kind = KIND_PLURAL[kindLabel(property)] ?? kindLabel(property);
  const rows = [
    { label: own, value: c.own, own: true },
    ...(c.sameKind ? [{ label: `${kind} em ${destinationName}`, value: c.sameKind.median, count: c.sameKind.count }] : []),
    ...(c.sameRegion && regionName ? [{ label: `Região ${regionName}`, value: c.sameRegion.median, count: c.sameRegion.count }] : []),
    { label: `Toda ${destinationName}`, value: c.city.median, count: c.city.count },
  ];
  const max = Math.max(...rows.map((r) => r.value));
  return (
    <figure>
      <ChartTitle title="Comparada com as outras" note={`Valor típico por noite, ${KIND_WHEN[c.kind]}`} />
      <ul className="space-y-3">
        {rows.map((r) => (
          <li key={r.label} className="text-sm">
            <span className="flex flex-wrap items-baseline justify-between gap-x-3">
              <span className={r.own ? "font-semibold" : ""}>{r.label}{"count" in r && <span className="text-muted"> · {r.count} anúncios</span>}</span>
              <span className="tabular-nums">
                <span className={r.own ? "font-semibold" : ""}>{formatBRL(r.value)}</span>
                {!r.own && <span className="text-muted"> · esta: {gapText(c.own, r.value)}</span>}
              </span>
            </span>
            <span aria-hidden className={`mt-1 block h-3 rounded-r ${r.own ? "bg-accent" : "bg-muted/45"}`} style={{ width: `${(r.value / max) * 100}%` }} />
          </li>
        ))}
      </ul>
    </figure>
  );
}

function Distribution({ c, destinationName, neighbor }: { c: PriceComparison; destinationName: string; neighbor: boolean }) {
  const max = Math.max(...c.bins.map((b) => b.count));
  const pct = (n: number) => Math.round((n / c.others) * 100);
  const others = neighbor ? `dos anúncios de ${destinationName}` : "dos outros anúncios";
  const position = c.pricier >= c.cheaper ? `Mais barata que ${pct(c.pricier)}% ${others}` : `Mais cara que ${pct(c.cheaper)}% ${others}`;
  return (
    <figure>
      <ChartTitle title={position} note={`Quantos anúncios de ${destinationName} há em cada faixa de preço por noite, ${KIND_WHEN[c.kind]}`} />
      <ol className="flex items-end gap-0.5 sm:gap-1">
        {c.bins.map((b) => (
          <li key={b.from} className="flex min-w-0 flex-1 flex-col items-center text-center text-[11px] sm:text-xs">
            <span className={`tabular-nums ${b.own ? "font-semibold" : "text-muted"}`}>{b.count}<span className="sr-only"> anúncios</span></span>
            <span aria-hidden className={`mt-1 block w-full rounded-t ${b.own ? "bg-accent" : "bg-muted/45"}`} style={{ height: Math.max(2, (b.count / max) * COLUMN_H) }} />
            <span className={`mt-1 leading-tight tabular-nums ${b.own ? "font-semibold" : "text-muted"}`}>
              <span className="sr-only">{b.to === undefined ? `a partir de ${formatBRL(b.from)}` : `de ${formatBRL(b.from)} a ${formatBRL(b.to - 1)}`}</span>
              <span aria-hidden>{b.from.toLocaleString("pt-BR")}{b.to === undefined && "+"}</span>
            </span>
            <span className="h-4 font-semibold text-accent">{b.own && "esta"}</span>
          </li>
        ))}
      </ol>
      <p className="mt-1 text-xs text-muted">Embaixo de cada coluna, o começo da faixa, em reais.</p>
    </figure>
  );
}

/** Uma barra por estadia coletada: mostra em que datas o preço sobe. */
function DateColumns({ stays }: { stays: StayPrice[] }) {
  if (stays.length === 0) return null;
  const max = Math.max(...stays.map((s) => s.nightly));
  const cheapest = Math.min(...stays.map((s) => s.nightly));
  const day = (iso: string) => WEEKDAY[new Date(`${iso}T12:00:00Z`).getUTCDay()];
  const mixed = new Set(stays.map((s) => s.kind)).size > 1;
  return (
    <figure>
      <ChartTitle title="Preço por data" note="Por noite, em estadia de 2 noites a partir do dia indicado" />
      {mixed && (
        <p aria-hidden className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
          <span className="flex items-center gap-2"><span className="size-3 rounded-sm bg-accent" />Fim de semana</span>
          <span className="flex items-center gap-2"><span className="size-3 rounded-sm border border-accent bg-accent-soft" />Dia de semana</span>
        </p>
      )}
      <ol className="space-y-1.5 text-sm">
        {stays.map((s) => (
          <li key={s.checkin} className="grid grid-cols-[5.5rem_minmax(0,1fr)] items-center gap-2">
            <span className="tabular-nums text-muted">{day(s.checkin)}, {formatDay(s.checkin)}<span className="sr-only">, {KIND_TITLE[s.kind].toLowerCase()}:</span></span>
            <span className="flex items-center gap-2">
              <span aria-hidden className={`block h-4 shrink-0 rounded-r ${s.kind === "weekend" ? "bg-accent" : "border border-accent bg-accent-soft"}`} style={{ width: `${(s.nightly / max) * 62}%` }} />
              <span className="whitespace-nowrap tabular-nums">
                {formatBRL(s.nightly)}
                {s.nightly === cheapest && cheapest < max && <span className="font-semibold"> · menor</span>}
              </span>
            </span>
          </li>
        ))}
      </ol>
    </figure>
  );
}
