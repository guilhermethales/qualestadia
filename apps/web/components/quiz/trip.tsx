import { Check, CircleHelp, Clock, Minus, MoonStar, Sun, Sunrise, Ticket, TriangleAlert, type LucideIcon } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import type { Period, QuizScene } from "@qe/content";
import { photoSrc } from "@/lib/photos";
import { WEEKDAY_LABEL } from "@/lib/quiz";
import type { LeftOut, TripPlan } from "@/lib/quiz-plan";
import type { Answer } from "@/lib/quiz-stays";
import type { CityPhoto } from "../guide-home";
import type { TourSheet, TourTrail } from "../tour";
import { Scene } from "./scenes";

/** Blocos do roteiro montado pelo quiz (`/quiz/<respostas>`), iguais para todos os destinos. */

export interface TripTour {
  slug: string;
  nome: string;
  foto?: CityPhoto;
  ficha: TourSheet;
  trilha?: TourTrail;
}

const PERIOD: Record<Period, { label: string; icon: LucideIcon }> = {
  manha: { label: "Manhã", icon: Sunrise },
  tarde: { label: "Tarde", icon: Sun },
  noite: { label: "Noite", icon: MoonStar },
};

export function TripDays({ plan, tours, scenes, free }: { plan: TripPlan; tours: Map<string, TripTour>; scenes: Map<string, QuizScene>; free: string }) {
  return (
    <ol className="grid gap-6 lg:grid-cols-2">
      {plan.days.map((d, i) => (
        <li key={d.weekday} className="overflow-hidden rounded-3xl border border-line bg-paper">
          <h3 className="flex items-baseline justify-between gap-3 bg-brand px-5 py-3.5 text-white">
            <span className="font-serif text-2xl font-semibold">Dia {i + 1}</span>
            <span className="font-medium">{WEEKDAY_LABEL[d.weekday]}</span>
          </h3>
          <div className="space-y-6 p-5">
            {d.periods.map(({ period, stops, continues }) => {
              // O passeio da manhã toma a tarde inteira: não há o que mostrar.
              if (stops.length === 0 && continues) return null;
              const { label, icon: Icon } = PERIOD[period];
              return (
                <section key={period} className="space-y-3">
                  <h4 className="flex items-center gap-2 text-sm font-semibold text-brand"><Icon aria-hidden className="size-4.5" />{label}{continues && <span className="font-normal text-muted">, na volta</span>}</h4>
                  {stops.length === 0 && <p className="text-muted">{free}</p>}
                  <ul className="space-y-4">
                    {stops.map((s) => {
                      const tour = s.passeio ? tours.get(s.passeio) : undefined;
                      const name = tour?.nome ?? s.titulo;
                      const href = tour ? `/o-que-fazer/${tour.slug}` : s.link;
                      return (
                        <li key={s.id} className="flex gap-4">
                          <Thumb photo={tour?.foto} scene={scenes.get(s.id)} />
                          <div className="min-w-0 flex-1 space-y-1.5">
                            <h5 className="text-lg leading-snug font-semibold">{href ? <Link href={href} className="hover:underline">{name}</Link> : name}</h5>
                            <p className="text-[0.9375rem] leading-relaxed">{s.texto}</p>
                            {tour && (
                              <ul className="space-y-1 text-sm text-muted">
                                <li className="flex gap-1.5"><Clock aria-hidden className="mt-0.5 size-4 shrink-0" /><span><span className="sr-only">Duração: </span>{tour.ficha.duracao}</span></li>
                                <li className="flex gap-1.5"><Ticket aria-hidden className="mt-0.5 size-4 shrink-0" /><span><span className="sr-only">Entrada: </span>{tour.ficha.entrada}</span></li>
                              </ul>
                            )}
                            {tour?.trilha && (
                              <details className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-950">
                                <summary className="flex items-center gap-1.5 font-semibold"><TriangleAlert aria-hidden className="size-4 shrink-0" />Confirme o acesso antes de ir</summary>
                                <p className="mt-1.5">{tour.trilha.situacao}</p>
                              </details>
                            )}
                            {href && <p><Link href={href} className="text-sm font-medium text-accent underline">Ver detalhes<span className="sr-only"> de {name}</span></Link></p>}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              );
            })}
          </div>
        </li>
      ))}
    </ol>
  );
}

function Thumb({ photo, scene }: { photo?: CityPhoto; scene?: QuizScene }) {
  return (
    <div className="relative size-22 shrink-0 overflow-hidden rounded-2xl bg-accent-soft">
      {scene ? <Scene name={scene} className="size-full" /> : photo && <Image src={photoSrc(photo.arquivo)} alt="" fill sizes="88px" className="object-cover" />}
    </div>
  );
}

const WHY: Record<LeftOut["reason"], string> = { full: "não coube nos dias que você tem", closed: "não abre nos dias da sua viagem" };

/** O que a pessoa quis e não entrou, com o motivo. */
export function TripLeftOut({ items, tours }: { items: LeftOut[]; tours: Map<string, TripTour> }) {
  if (items.length === 0) return null;
  return (
    <div className="rounded-2xl border border-line bg-paper p-5">
      <h3 className="text-lg font-semibold">Ficou para a próxima</h3>
      <ul className="mt-2 space-y-1.5">
        {items.map((l) => {
          const tour = l.passeio ? tours.get(l.passeio) : undefined;
          return <li key={l.id}>{tour ? <Link href={`/o-que-fazer/${tour.slug}`} className="font-medium underline">{tour.nome}</Link> : <span className="font-medium">{l.titulo}</span>}: {WHY[l.reason]}.</li>;
        })}
      </ul>
    </div>
  );
}

const WISH: Record<Answer, { icon: LucideIcon; tone: string; note?: string }> = {
  yes: { icon: Check, tone: "text-emerald-700" },
  unknown: { icon: CircleHelp, tone: "text-muted", note: "a confirmar" },
  no: { icon: Minus, tone: "text-muted", note: "não atende" },
};

/** O que a hospedagem confirma do que a pessoa pediu. Sem informação é "a confirmar", nunca "não". */
export function WishList({ wishes }: { wishes: { label: string; state: Answer }[] }) {
  const met = wishes.filter((w) => w.state === "yes").length;
  return (
    <div className="space-y-2 rounded-2xl bg-accent-soft p-4">
      <p className="font-semibold">{met === wishes.length ? (met === 1 ? "Atende o seu pedido" : `Atende os seus ${met} pedidos`) : `Atende ${met} de ${wishes.length} pedidos`}</p>
      <ul className="space-y-1 text-sm">
        {wishes.map((w) => {
          const { icon: Icon, tone, note } = WISH[w.state];
          return <li key={w.label} className="flex items-start gap-2"><Icon aria-hidden className={`mt-0.5 size-4 shrink-0 ${tone}`} strokeWidth={2.5} /><span>{w.label}{note && <span className="text-muted">: {note}</span>}</span></li>;
        })}
      </ul>
    </div>
  );
}
