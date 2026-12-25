import Link from "next/link";
import { ateLugar, filterChoices, filterStateToQuery, type DestinationConfig, type FilterState, type PlaceName, type Property } from "@qe/domain";
import { activeFilters, quickFilters } from "@/lib/filters";
import { FilterDrawer, FilterDrawerButton, FilterForm } from "./filter-client";

/**
 * Painel de filtros como <form method="get">: funciona sem JavaScript e gera URLs
 * /hospedagens?f=a&f=b&ate=10, que o parser normaliza (ADR-0020: noindex,follow). Com JavaScript, cada
 * marcação aplica na hora (`FilterForm`).
 */
export function FilterPanel({ config, state, anchorPlace }: { config: DestinationConfig; state: FilterState; anchorPlace?: PlaceName }) {
  const groups = new Map<string, DestinationConfig["filters"]>();
  for (const f of config.filters) groups.set(f.group, [...(groups.get(f.group) ?? []), f]);
  const walk = config.walkFilters[0];
  return (
    // A chave remonta o formulário quando os filtros mudam por um link (filtro rápido, "×").
    <FilterForm key={filterStateToQuery(state)} className="space-y-5 rounded-xl border border-line bg-paper p-4 text-sm">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold text-ink max-md:sr-only">Filtros</h2>
        <Link href="/hospedagens" className="text-accent underline">
          Limpar
        </Link>
      </div>
      {walk && (
        <fieldset className="space-y-2">
          <legend className="font-medium text-ink">Distância a pé {anchorPlace ? ateLugar(anchorPlace) : "até o centro"}</legend>
          <div className="flex flex-wrap gap-2">
            <label className="flex items-center gap-1.5 rounded-full border border-line px-3 py-1">
              <input type="radio" name="ate" value="" defaultChecked={!state.walkMax} />
              Qualquer
            </label>
            {walk.optionsMin.map((m) => (
              <label key={m} className="flex items-center gap-1.5 rounded-full border border-line px-3 py-1">
                <input type="radio" name="ate" value={m} defaultChecked={state.walkMax === m} />
                Até {m} min
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {[...groups.entries()].map(([group, filters]) => (
        <fieldset key={group} className="space-y-2">
          <legend className="font-medium text-ink">{group}</legend>
          {filters.flatMap((f) =>
            filterChoices(f).map((o) => (
              <label key={o.slug} className="flex items-center gap-2">
                <input type="checkbox" name="f" value={o.slug} defaultChecked={state.tokens.includes(o.slug)} />
                {o.label}
              </label>
            )),
          )}
        </fieldset>
      ))}
      <button type="submit" className="sticky bottom-0 w-full rounded-lg bg-accent px-4 py-2.5 font-medium text-accent-ink shadow-[0_-8px_16px_var(--color-paper)] md:static md:shadow-none">
        Ver hospedagens
      </button>
    </FilterForm>
  );
}

const chip = "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-sm whitespace-nowrap";

/**
 * Acima da lista: filtros rápidos com a contagem, o botão do painel inteiro (celular) e os filtros
 * ligados, cada um com "×". Os links não são seguidos pelos buscadores: a combinação é `noindex`.
 */
export function FilterBar({ all, config, state }: { all: Property[]; config: DestinationConfig; state: FilterState }) {
  const quick = quickFilters(all, config, state);
  const active = activeFilters(config, state, (m) => `Até ${m} min a pé`);
  return (
    <div className="space-y-3">
      <div className="-mx-5 flex gap-2 overflow-x-auto px-5 pb-1 md:mx-0 md:flex-wrap md:overflow-visible md:px-0">
        <FilterDrawerButton active={active.length} className={`${chip} border-ink font-medium text-ink md:hidden`} />
        {quick.map((c) => (
          <Link
            key={c.key}
            href={c.href}
            rel="nofollow"
            prefetch={false}
            scroll={false}
            aria-pressed={c.on}
            className={c.on ? `${chip} border-accent bg-accent text-accent-ink` : `${chip} border-line bg-paper text-ink hover:border-ink`}
          >
            {c.label}
            {c.count !== undefined && <span className="text-xs text-muted">{c.count}</span>}
          </Link>
        ))}
      </div>
      {active.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted">Filtros ligados:</span>
          {active.map((a) => (
            <Link key={a.key} href={a.href} rel="nofollow" prefetch={false} scroll={false} className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-3 py-1 text-ink">
              {a.label} <span aria-hidden>×</span>
              <span className="sr-only">(tirar)</span>
            </Link>
          ))}
          <Link href="/hospedagens" scroll={false} className="text-accent underline">Limpar</Link>
        </div>
      )}
    </div>
  );
}

/** Painel inteiro: ao lado da lista no computador, gaveta no celular. */
export function FilterAside(props: { config: DestinationConfig; state: FilterState; anchorPlace?: PlaceName }) {
  return (
    <aside>
      <FilterDrawer>
        <FilterPanel {...props} />
      </FilterDrawer>
    </aside>
  );
}
