import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { site as siteParam } from "next/root-params";
import { ateLugar, mainAnchor } from "@qe/domain";
import { Track } from "@/components/analytics";
import { PhotoCredit, Section } from "@/components/guide-home";
import { ListingCard } from "@/components/listing-explorer";
import { ShareTrip } from "@/components/quiz/share";
import { TripDays, TripLeftOut, WishList } from "@/components/quiz/trip";
import { getBundle, getQuiz, getQuizStays, getToursIndex, publishedGuides } from "@/lib/data";
import { daysLabel } from "@/lib/itinerary";
import { cardData } from "@/lib/listing";
import { sourcesNote } from "@/lib/listing-facts";
import { pageMetadata } from "@/lib/metadata";
import { photoSrc } from "@/lib/photos";
import { COMPANY_LABEL, decodeTrip, travelerProfile, WEEKDAY_LABEL } from "@/lib/quiz";
import { planTrip } from "@/lib/quiz-plan";
import { requireGuide } from "@/lib/site";

/**
 * Roteiro montado pelo quiz (ADR-0048). As respostas estão no endereço, sem nada da pessoa: é o link que
 * se compartilha, e quem o recebe vê o roteiro direto. Fora dos buscadores.
 */
export const ensureStatic = "navigation";
export const instant = false;

/** Um exemplo por guia, que o `ensureStatic` exige; os outros saem no primeiro acesso. */
export async function generateStaticParams() {
  return (await publishedGuides()).map((g) => ({ site: g.slug, codigo: "casal-2-sexta" }));
}

type Props = PageProps<"/[site]/quiz/[codigo]">;

async function loadTrip(dest: string, code: string) {
  const [quiz, tours] = await Promise.all([getQuiz(dest), getToursIndex(dest)]);
  const trip = quiz && decodeTrip(code, quiz.cartas);
  if (!trip) return null;
  const plan = planTrip(quiz, trip.setup, trip.likes);
  const bySlug = new Map(tours.map((t) => [t.slug, t]));
  const planned = new Set(plan.days.flatMap((d) => d.periods.flatMap((p) => p.stops.map((s) => s.passeio))));
  // A foto do topo é a do primeiro passeio pedido que entrou no roteiro.
  const wanted = quiz.cartas.find((c) => trip.likes.has(c.id) && c.foto_de && planned.has(c.foto_de) && bySlug.get(c.foto_de)?.foto);
  const cover = bySlug.get(wanted?.foto_de ?? "")?.foto ?? quiz.foto;
  return { quiz, tours: bySlug, plan, cover, profile: travelerProfile(quiz.perfis, trip.likes), ...trip };
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const site = requireGuide(await siteParam());
  const { codigo } = await props.params;
  const [trip, { config }] = await Promise.all([loadTrip(site.destination, codigo), getBundle(site.destination)]);
  if (!trip) return {};
  return pageMetadata(site, {
    title: `Roteiro de ${daysLabel(trip.setup.dias)} em ${config.name}: ${trip.profile.nome}`,
    description: `Um roteiro dia a dia em ${config.name}, montado pelas respostas de quem vai viajar. Veja e monte o seu.`,
    path: `/quiz/${codigo}`,
    photo: trip.cover,
    indexable: false,
  });
}

export default async function TripPage(props: Props) {
  const site = requireGuide(await siteParam());
  const dest = site.destination;
  const { codigo } = await props.params;
  const [trip, bundle, stays] = await Promise.all([loadTrip(dest, codigo), getBundle(dest), getQuizStays(dest, codigo)]);
  if (!trip) notFound();
  const { config } = bundle;
  const { setup, plan, profile, cover, quiz, tours } = trip;
  const anchorSlug = mainAnchor(config);
  const anchor = bundle.places.find((p) => p.slug === anchorSlug);
  const days = daysLabel(setup.dias);
  const text = `Olha este roteiro de ${days} em ${config.name}:`;
  const sources = sourcesNote(stays.map((s) => s.property));
  return (
    <div className="space-y-12 pb-20 md:pb-0">
      <header className="space-y-2">
        <div className="relative isolate flex min-h-[26rem] flex-col justify-end overflow-hidden rounded-3xl p-6 text-white sm:p-10">
          <Image src={photoSrc(cover.arquivo)} alt={cover.alt} fill priority sizes="(min-width: 1152px) 1112px, 100vw" className="-z-10 object-cover" />
          <div aria-hidden className="absolute inset-0 -z-10 bg-linear-to-t from-black/90 via-black/55 to-black/5" />
          <div className="max-w-2xl space-y-4">
            <p className="w-max rounded-full bg-brand px-4 py-1.5 font-semibold">{profile.nome}</p>
            <h1 className="font-serif text-4xl leading-[1.08] font-semibold text-balance sm:text-5xl">Roteiro de {days} em {config.name}</h1>
            <p className="text-lg text-white/95">{profile.frase}</p>
            <p className="text-white/85">{[COMPANY_LABEL[setup.quem], setup.chegada ? `começando na ${WEEKDAY_LABEL[setup.chegada].toLowerCase()}` : undefined].filter(Boolean).join(", ")}</p>
            {/* No celular, a barra fixa do rodapé já compartilha. */}
            <div className="hidden md:block"><ShareTrip text={text} slug={codigo} /></div>
          </div>
        </div>
        <p className="text-xs text-muted"><PhotoCredit photo={cover} /></p>
      </header>

      <Section id="roteiro" title="Dia a dia" intro={setup.chegada ? undefined : "Você ainda não sabe o dia da chegada, então o roteiro começa na sexta, quando mais coisa abre."}>
        <TripDays plan={plan} tours={tours} scenes={new Map(quiz.paradas.flatMap((s) => (s.cena ? [[s.id, s.cena] as const] : [])))} free={quiz.livre} />
        <TripLeftOut items={plan.leftOut} tours={tours} />
        <p className="text-sm text-muted">Horários e acessos mudam: confirme antes de ir. As fontes e a data da conferência estão na página de cada passeio.</p>
      </Section>

      {stays.length > 0 && (
        <Section id="hospedagens" title="3 lugares para ficar que combinam com você" intro="Escolhidos pelo que cada anúncio confirma dos seus pedidos; no empate, pela nota do guia. Pagamento não muda a ordem.">
          <ol className="grid gap-6 md:grid-cols-3">
            {stays.map(({ property, wishes }, i) => (
              <li key={property.slug} className="flex flex-col gap-3">
                <div className="flex-1"><ListingCard card={cardData(property, { anchor: anchor?.slug, regions: bundle.regions, config, beach: bundle.beach })} position={i + 1} pageType="collection" anchorLabel={anchor && ateLugar(anchor)} eager={false} /></div>
                <WishList wishes={wishes} />
              </li>
            ))}
          </ol>
          {sources && <p className="text-xs text-muted">{sources}</p>}
        </Section>
      )}

      <section className="flex flex-col items-center gap-4 rounded-3xl bg-accent-soft px-6 py-10 text-center">
        <h2 className="font-serif text-3xl font-semibold">Recebeu este roteiro de alguém?</h2>
        <p className="text-muted">Monte o seu em 2 minutos e comparem.</p>
        <Link href="/quiz" className="rounded-full bg-brand px-7 py-3.5 font-semibold text-white">Montar o meu</Link>
      </section>
      <ShareTrip text={text} slug={codigo} sticky />
      <Track event="quiz_trip_viewed" props={{ page_type: "quiz_trip", days: setup.dias, company: setup.quem }} />
    </div>
  );
}
