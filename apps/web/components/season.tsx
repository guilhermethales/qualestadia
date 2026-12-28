import Link from "next/link";
import { CROWD_LEVELS, RATE_LEVELS, type Season } from "@qe/content";
import { plural } from "@/lib/format";
import { capitalize, CROWD_LABEL, MONTH_LABEL, monthRanges, RATE_LABEL } from "@/lib/season";
import type { CityEvent } from "@/lib/tours";
import { FactTable } from "./editorial";

/** Blocos da página "Quando ir" (`content/<destino>/quando-ir.mdx`), iguais para todos os destinos. */

type SeasonMonth = Season["meses"][number];

const deg = (n: number) => `${Math.round(n)}°`;

/** Altura dos gráficos, em px. */
const RAIN_H = 120;
const TEMP_H = 110;
const LEVEL_H = 44;

/**
 * O ano em uma tabela só: uma coluna por mês e um gráfico por linha, alinhados. Os valores estão escritos
 * em cada célula, então leitor de tela e robô leem o mesmo que o desenho mostra.
 */
export function YearChart({ season, city }: { season: Season; city: string }) {
  const { meses, melhores_meses } = season;
  const rainMax = Math.max(1, ...meses.map((m) => m.chuva_mm));
  const lo = Math.min(...meses.map((m) => m.min));
  const span = Math.max(1, Math.max(...meses.map((m) => m.max)) - lo);
  const cell = (m: SeasonMonth) => `px-0.5 text-center align-bottom sm:px-1.5 ${melhores_meses.includes(m.mes) ? "bg-accent-soft" : ""}`;
  const group = (title: string, note: string) => (
    <tr>
      <th colSpan={12} scope="rowgroup" className="pt-6 pb-2 text-left font-semibold">
        {title} <span className="font-normal text-muted">{note}</span>
      </th>
    </tr>
  );
  return (
    <figure className="space-y-3 rounded-xl border border-line bg-paper p-4 sm:p-6">
      <table className="w-full table-fixed border-collapse text-sm">
        <caption className="sr-only">Chuva, temperatura, movimento e diárias em {city}, mês a mês</caption>
        <thead>
          <tr>
            {meses.map((m) => (
              <th key={m.mes} scope="col" className={`${cell(m)} rounded-t-lg py-2 font-medium`}>
                <abbr title={MONTH_LABEL[m.mes]} className="no-underline">
                  <span className="sm:hidden">{MONTH_LABEL[m.mes].charAt(0).toUpperCase()}</span>
                  <span className="hidden sm:inline">{MONTH_LABEL[m.mes].slice(0, 3)}</span>
                </abbr>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {group("Chuva", "média do mês, em mm")}
          <tr>
            {meses.map((m) => (
              <td key={m.mes} className={cell(m)}>
                <span className="block text-[11px] tabular-nums sm:text-sm">{Math.round(m.chuva_mm)}</span>
                <span aria-hidden className="mx-auto block w-full max-w-10 rounded-t bg-accent" style={{ height: Math.max(2, (m.chuva_mm / rainMax) * RAIN_H) }} />
              </td>
            ))}
          </tr>
        </tbody>
        <tbody>
          {group("Temperatura", "máxima e mínima médias, em °C")}
          <tr>
            {meses.map((m) => (
              <td key={m.mes} className={cell(m)}>
                <span className="block text-[11px] tabular-nums sm:text-sm">{deg(m.max)}</span>
                <span aria-hidden className="mx-auto block w-3 rounded-full bg-brand sm:w-4" style={{ height: Math.max(4, ((m.max - m.min) / span) * TEMP_H) }} />
                <span className="block text-[11px] text-muted tabular-nums sm:text-sm" style={{ marginBottom: ((m.min - lo) / span) * TEMP_H }}>{deg(m.min)}</span>
              </td>
            ))}
          </tr>
        </tbody>
        <tbody>
          {group("Movimento", "de vazia a lotada")}
          <LevelRow months={meses} cell={cell} level={(m) => CROWD_LEVELS.indexOf(m.movimento) + 1} of={CROWD_LEVELS.length} label={(m) => CROWD_LABEL[m.movimento]} />
        </tbody>
        <tbody>
          {group("Diárias", "tendência, sem valores: baixas, médias ou altas")}
          <LevelRow months={meses} cell={cell} level={(m) => RATE_LEVELS.indexOf(m.diarias) + 1} of={RATE_LEVELS.length} label={(m) => RATE_LABEL[m.diarias]} />
        </tbody>
      </table>
      <figcaption className="space-y-1 text-xs text-muted">
        <span className="flex items-center gap-2 text-sm text-ink">
          <span aria-hidden className="size-4 shrink-0 rounded bg-accent-soft ring-1 ring-line" />
          Melhores meses: {monthRanges(melhores_meses)}
        </span>
        <StationNote season={season} city={city} />
      </figcaption>
    </figure>
  );
}

function LevelRow({ months, cell, level, of, label }: { months: SeasonMonth[]; cell: (m: SeasonMonth) => string; level: (m: SeasonMonth) => number; of: number; label: (m: SeasonMonth) => string }) {
  return (
    <tr>
      {months.map((m) => (
        <td key={m.mes} className={`${cell(m)} pb-1`}>
          <span aria-hidden className="flex flex-col-reverse gap-0.5" style={{ height: LEVEL_H }}>
            {Array.from({ length: of }, (_, i) => <span key={i} className={`mx-auto w-full max-w-10 flex-1 rounded-xs ${i < level(m) ? "bg-accent" : "bg-line"}`} />)}
          </span>
          <span className="sr-only text-xs lg:not-sr-only lg:mt-1 lg:block">{label(m)}</span>
        </td>
      ))}
    </tr>
  );
}

export function StationNote({ season: { estacao }, city }: { season: Season; city: string }) {
  const km = Math.round(estacao.distancia_km);
  return (
    <span className="block">
      Clima: médias de {estacao.periodo} da <a href={estacao.url} className="underline">estação {estacao.nome}</a>
      {km > 0 && `, a cerca de ${km} km de ${city}`}. Movimento e diárias: leitura do guia.
    </span>
  );
}

/** Os mesmos números em linhas, um mês por linha: o formato mais fácil de citar e copiar. */
export function MonthTable({ season, city }: { season: Season; city: string }) {
  return (
    <FactTable
      caption={`${city} mês a mês: chuva, temperatura, movimento e diárias`}
      columns={["Mês", "Chuva", "Dias com chuva", "Mínima e máxima", "Movimento", "Diárias"]}
      minWidth="40rem"
      rows={season.meses.map((m) => ({
        key: m.mes,
        head: <a href={`#${m.mes}`} className="underline">{capitalize(MONTH_LABEL[m.mes])}</a>,
        cells: [`${Math.round(m.chuva_mm)} mm`, m.dias_chuva, `${Math.round(m.min)} a ${Math.round(m.max)} °C`, CROWD_LABEL[m.movimento], RATE_LABEL[m.diarias]],
      }))}
    />
  );
}

export function MonthCards({ season, city }: { season: Season; city: string }) {
  return (
    <ul className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
      {season.meses.map((m) => {
        const events = season.eventos.filter((e) => e.meses.includes(m.mes));
        const best = season.melhores_meses.includes(m.mes);
        return (
          <li key={m.mes} id={m.mes} className="flex scroll-mt-4 flex-col gap-2 rounded-xl border border-line bg-paper p-5">
            {best && <p className="self-start rounded-full bg-accent-soft px-3 py-0.5 text-xs font-medium">Entre os melhores meses</p>}
            <h3 className="font-serif text-xl font-semibold">{city} em {MONTH_LABEL[m.mes]}</h3>
            <p className="font-medium text-brand">{m.titulo}</p>
            <p className="text-sm">{m.texto}</p>
            {events.length > 0 && <p className="text-sm text-muted">No calendário: {events.map((e) => e.nome).join(", ")}.</p>}
            <table className="mt-auto w-full border-t border-line text-sm">
              <caption className="sr-only">{city} em {MONTH_LABEL[m.mes]}: temperatura, chuva, movimento e diárias</caption>
              <tbody>
                {[
                  ["Temperatura", `${Math.round(m.min)} a ${Math.round(m.max)} °C`],
                  ["Chuva", `${Math.round(m.chuva_mm)} mm em ${plural(m.dias_chuva, "dia", "dias")}`],
                  ["Movimento", CROWD_LABEL[m.movimento]],
                  ["Diárias", RATE_LABEL[m.diarias]],
                ].map(([label, value]) => (
                  <tr key={label} className="border-b border-line last:border-0">
                    <th scope="row" className="py-1.5 pr-3 text-left font-normal text-muted">{label}</th>
                    <td className="py-1.5 text-right font-medium tabular-nums">{value}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </li>
        );
      })}
    </ul>
  );
}

/** `slug`: o evento tem página no guia, e o nome leva a ela em vez do site oficial. */
export function EventTable({ items, city }: { items: CityEvent[]; city: string }) {
  return (
    <FactTable
      caption={`Feriados e eventos que mudam o movimento em ${city}`}
      columns={["Evento", "Quando", "O que muda"]}
      minWidth="36rem"
      rows={items.map((e) => ({ key: `${e.nome} ${e.quando}`, head: e.slug ? <Link href={`/o-que-fazer/${e.slug}`} className="underline">{e.nome}</Link> : e.url ? <a href={e.url} className="underline">{e.nome}</a> : e.nome, cells: [e.quando, e.efeito] }))}
    />
  );
}

export function BestFor({ items }: { items: Season["melhor_para"] }) {
  return (
    <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {items.map((b) => (
        <li key={b.perfil} className="space-y-1 rounded-xl border border-line bg-paper p-5">
          <h3 className="text-sm text-muted">{b.perfil}</h3>
          <p className="font-serif text-xl font-semibold">{capitalize(monthRanges(b.meses))}</p>
          <p className="text-sm">{b.motivo}</p>
        </li>
      ))}
    </ul>
  );
}
