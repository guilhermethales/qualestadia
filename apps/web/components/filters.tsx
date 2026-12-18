import Link from "next/link";
import { ateLugar, type DestinationConfig, type FilterState, type PlaceName } from "@qe/domain";

/**
 * Painel de filtros como <form method="get">: funciona sem JavaScript e gera URLs
 * /hospedagens?f=a&f=b&ate=10, que o parser normaliza (ADR-0020: noindex,follow).
 */
export function FilterPanel({ config, state, anchorPlace }: { config: DestinationConfig; state: FilterState; anchorPlace?: PlaceName }) {
  const groups = new Map<string, DestinationConfig["filters"]>();
  for (const f of config.filters) groups.set(f.group, [...(groups.get(f.group) ?? []), f]);
  const walk = config.walkFilters[0];
  return (
    <form method="get" action="/hospedagens" className="space-y-5 rounded-xl border border-line bg-paper p-4 text-sm">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold text-ink">Filtros</h2>
        <Link href="/hospedagens" className="text-accent underline">
          Limpar
        </Link>
      </div>
      {walk && (
        <fieldset className="space-y-2">
          <legend className="font-medium text-ink">Distância a pé {anchorPlace ? ateLugar(anchorPlace) : "até o centro"}</legend>
          <div className="flex flex-wrap gap-2">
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
            (f.kind === "enum_multi" ? (f.options ?? []) : [{ slug: f.slug, label: f.label }]).map((o) => (
              <label key={o.slug} className="flex items-center gap-2">
                <input type="checkbox" name="f" value={o.slug} defaultChecked={state.tokens.includes(o.slug)} />
                {o.label}
              </label>
            )),
          )}
        </fieldset>
      ))}
      <button type="submit" className="w-full rounded-lg bg-accent px-4 py-2 font-medium text-accent-ink">
        Aplicar filtros
      </button>
    </form>
  );
}
