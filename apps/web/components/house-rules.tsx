import type { Property } from "@qe/domain";
import { formatDate } from "@/lib/format";
import { houseRulesOf } from "@/lib/house-rules";

/** "Regras da casa", com o anúncio e a data da leitura na nota de baixo (ADR-0039). Sem regras, nada. */
export function HouseRulesSection({ property }: { property: Pick<Property, "listingRules"> }) {
  const view = houseRulesOf(property);
  if (!view) return null;
  return (
    <section className="space-y-3">
      <h2 className="font-serif text-2xl font-semibold">Regras da casa</h2>
      <dl className="grid gap-x-10 gap-y-4 rounded-xl border border-line bg-paper p-5 sm:grid-cols-2">
        {view.rows.map((r) => (
          <div key={r.key}>
            <dt className="text-sm text-muted">{r.label}</dt>
            <dd className="font-medium">{r.text}</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-muted">Lido no anúncio do {view.source} em {formatDate(view.observedAt)}. Confirme as regras na reserva.</p>
    </section>
  );
}
