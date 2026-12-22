import Link from "next/link";
import { Section } from "./guide-home";

export interface ItineraryDay {
  titulo: string;
  periodos: { quando: "manha" | "tarde" | "noite"; texto: string; passeios: string[] }[];
}

const WHEN = { manha: "Manhã", tarde: "Tarde", noite: "Noite" } as const;

/** Roteiro por dia e período. Os passeios citados viram link para a ficha, com horário e fonte. */
export function Itinerary({ days, tours, city }: { days: ItineraryDay[]; tours: { slug: string; nome: string }[]; city: string }) {
  return (
    <Section id="roteiro" title={days.length > 1 ? `Roteiro em ${city}, dia a dia` : `Roteiro em ${city}`}>
      <ol className="space-y-4">
        {days.map((d, i) => (
          <li key={d.titulo} className="space-y-4 rounded-xl border border-line bg-paper p-5">
            <h3 id={`roteiro-${i + 1}`} className="font-serif text-xl font-semibold">{d.titulo}</h3>
            <dl className="space-y-3">
              {d.periodos.map((p) => {
                const links = p.passeios.flatMap((s) => tours.find((t) => t.slug === s) ?? []);
                return (
                  <div key={p.quando} className="gap-4 sm:grid sm:grid-cols-[5rem_1fr]">
                    <dt className="font-semibold text-brand">{WHEN[p.quando]}</dt>
                    <dd className="max-w-3xl">
                      {p.texto}
                      {links.length > 0 && (
                        <span className="mt-1 block text-sm text-muted">
                          Detalhes: {links.map((t, n) => <span key={t.slug}>{n > 0 && " · "}<Link href={`/o-que-fazer/${t.slug}`} className="underline">{t.nome}</Link></span>)}
                        </span>
                      )}
                    </dd>
                  </div>
                );
              })}
            </dl>
          </li>
        ))}
      </ol>
    </Section>
  );
}
