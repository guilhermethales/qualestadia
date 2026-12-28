import Image from "next/image";
import { skipOptimizer } from "@/lib/images";
import Link from "next/link";
import { daysLabel, type ItineraryDay, type ItineraryTour } from "@/lib/itinerary";
import { FactTable } from "./editorial";
import { PhotoCredit, Section, type CityPhoto } from "./guide-home";

/** Blocos das páginas de roteiro (`content/<destino>/roteiros/`), iguais para todos os destinos. */

export interface ItineraryCard {
  slug: string;
  dias: number;
  cabe: string;
  para_quem: string;
  foto?: CityPhoto;
}

const WHEN = { manha: "Manhã", tarde: "Tarde", noite: "Noite" } as const;

/** Roteiro por dia e período. Os passeios citados viram link para a ficha, com horário e fonte. */
export function Itinerary({ days, tours, city }: { days: ItineraryDay[]; tours: ItineraryTour[]; city: string }) {
  return (
    <Section id="roteiro" title={days.length > 1 ? `Roteiro em ${city}, dia a dia` : `Roteiro em ${city}`}>
      <ol className="space-y-4">
        {days.map((d, i) => (
          <li key={d.titulo} className="space-y-4 rounded-xl border border-line bg-paper p-5">
            <h3 id={`dia-${i + 1}`} className="font-serif text-xl font-semibold">{d.titulo}</h3>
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
            {(d.como_andar || d.plano_b) && (
              <div className="max-w-3xl space-y-2 border-t border-line pt-3 text-sm">
                {d.como_andar && <p><strong>Deslocamento:</strong> {d.como_andar}</p>}
                {d.plano_b && <p><strong>Se {d.plano_b.se}:</strong> {d.plano_b.texto}</p>}
              </div>
            )}
          </li>
        ))}
      </ol>
    </Section>
  );
}

/** Compara as durações: o que cabe em cada uma e para quem serve. */
export function ItineraryTable({ items, city }: { items: ItineraryCard[]; city: string }) {
  return (
    <FactTable
      caption={`Roteiros em ${city}, por número de dias`}
      minWidth="640px"
      columns={["Tempo", "O que cabe", "Para quem"]}
      rows={items.map((i) => ({ key: i.slug, head: <Link href={`/o-que-fazer/roteiros/${i.slug}`} className="underline">{daysLabel(i.dias)}</Link>, cells: [i.cabe, i.para_quem] }))}
    />
  );
}

export function ItineraryCards({ items }: { items: ItineraryCard[] }) {
  return (
    <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {items.map((i) => (
        <li key={i.slug} className="relative flex flex-col overflow-hidden rounded-xl border border-line bg-paper">
          {i.foto && (
            <div className="relative aspect-[4/3] bg-accent-soft">
              <Image src={i.foto.arquivo} unoptimized={skipOptimizer(i.foto.arquivo)} alt={i.foto.alt} fill sizes="(min-width: 1024px) 270px, (min-width: 640px) 50vw, 100vw" className="object-cover" />
            </div>
          )}
          <div className="flex flex-1 flex-col gap-2 p-4">
            <h3 className="font-serif text-xl leading-snug font-semibold">
              <Link href={`/o-que-fazer/roteiros/${i.slug}`} className="after:absolute after:inset-0 hover:underline">Roteiro de {daysLabel(i.dias)}</Link>
            </h3>
            <p className="text-sm text-muted">{i.cabe}</p>
            {i.foto && <p className="relative z-10 mt-auto text-xs text-muted"><PhotoCredit photo={i.foto} /></p>}
          </div>
        </li>
      ))}
    </ul>
  );
}
