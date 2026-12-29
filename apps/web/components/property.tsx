import {
  CHANNEL_LABEL,
  isPartialListing,
  orderedChannels,
  roomChannels,
  type AttributeValue,
  type BookingLink,
  type PageType,
  type Property,
} from "@qe/domain";
import { descriptionParagraphs } from "@/lib/description";
import { formatDate, formatDay, plural } from "@/lib/format";
import { SOURCE_NAME, TAXES_TEXT, bandText, cardPrice, cardRatings, collectedDay, formatScore, levelOf, levelText, occupancyLabel, ratingsOf, splitUnitRanges } from "@/lib/listing-facts";
import Link from "next/link";
import { GROUP_TEXT, RANKING_MIN, formatGuideScore, guidePartLabel, guidePartText, guidePosition } from "@/lib/guide-score";
import { AirVent, Check, CircleHelp, Coffee, CookingPot, SquareParking, ThumbsUp, TriangleAlert, Waves, Wifi, X, type LucideIcon } from "lucide-react";
import { amenitySummaryOf, keyAmenities } from "@/lib/amenities";
import { AmenityList } from "./amenities";
import { OutboundLink } from "./analytics";
import { StayDatesToggle } from "./stay-dates";

const reviewCount = (n: number) => `${n.toLocaleString("pt-BR")} ${n === 1 ? "avaliação" : "avaliações"}`;

/** Tipo de página da lista, enviado ao /ir/ e ao PostHog (`page_type`). */
export type ListPageType = Exclude<PageType, "property" | "unknown">;

/** Links de saída de uma hospedagem: gerais (Booking > Airbnb); só por quarto ou por casa quando não há geral. */
function outboundLinks(property: Property) {
  const general = orderedChannels(property);
  const perRoom = roomChannels(property);
  return general.length > 0 ? { primary: general, secondary: perRoom } : { primary: perRoom, secondary: [] };
}

/**
 * Canais que recebem as datas da busca na saída (Booking e Airbnb), para o texto do seletor de datas:
 * "Booking", "Airbnb" ou "Booking e o Airbnb". Sem nenhum, a ficha não mostra o seletor.
 */
export function staySources(property: Property): string | undefined {
  const { primary, secondary } = outboundLinks(property);
  const names = [...new Set([...primary, ...secondary].map((l) => l.channel))]
    .filter((c): c is "booking" | "airbnb" => c === "booking" || c === "airbnb")
    .map((c) => SOURCE_NAME[c]);
  return names.length ? names.join(" e o ") : undefined;
}

/**
 * Nota e preço logo abaixo do nome, com a fonte: o que decide se vale continuar na ficha. A data da
 * leitura e a da coleta ficam nas seções de notas e de preço da mesma página (ADR-0041).
 */
export function StaySummary({ property }: { property: Property }) {
  const ratings = cardRatings(property);
  const price = cardPrice(property);
  const { google, guideScore } = property;
  if (!ratings && !price && !google && !guideScore) return null;
  return (
    <div className="grid grid-cols-2 gap-x-4 gap-y-2 sm:flex sm:flex-wrap sm:gap-x-8">
      {guideScore && (
        <p>
          <a href="#nota-do-guia" className="text-muted underline">Nota do guia</a> <span className="text-lg font-semibold text-ink">{formatGuideScore(guideScore.score)}</span>
          <span className="text-muted">/10</span>
          <span className="block text-xs text-muted">{guideScore.position}º de {guideScore.ranked} no ranking de {GROUP_TEXT[guideScore.group]}</span>
          <span className="block text-xs text-muted">É a posição na cidade, não a nota dos hóspedes.</span>
        </p>
      )}
      {ratings?.items.map((r) => (
        <p key={r.key}>
          <span className="text-muted">{r.label}</span> <span className="text-lg font-semibold text-ink">{r.score}</span>
          <span className="text-muted">/{r.scale}</span>
          <span className="block text-xs text-muted">{r.reviews}</span>
        </p>
      ))}
      {google && (
        <p>
          <span className="text-muted">Google Maps</span> <span className="text-lg font-semibold text-ink">{formatScore({ score: google.score, scale: 5 })}</span>
          <span className="text-muted">/5</span>
          <span className="block text-xs text-muted">{reviewCount(google.reviewCount)}</span>
        </p>
      )}
      {price && (
        <p className="col-span-2">
          <span className="text-muted">Fim de semana a partir de</span> <span className="text-lg font-semibold text-ink">{price.from}</span>
          <span className="text-muted">/noite no {price.source}</span>
          <span className="block text-xs text-muted">{price.occupancy}</span>
        </p>
      )}
    </div>
  );
}

/**
 * Sem coluna lateral, o botão de reserva acompanha a rolagem e para no fim da ficha. É o mesmo canal do botão
 * principal; o preço só aparece se for desse canal.
 */
export function BookingBar({ property, pageType }: { property: Property; pageType: PageType }) {
  const link = outboundLinks(property).primary[0];
  if (!link) return null;
  const source = CHANNEL_LABEL[link.channel].replace(/^Ver no /, "");
  const price = cardPrice(property);
  const shown = price?.source === source && !isPartialListing(link) ? price : undefined;
  const sources = staySources(property);
  return (
    <div className="sticky bottom-0 z-20 -mx-5 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line bg-paper px-5 py-3 lg:hidden">
      {sources && <StayDatesToggle />}
      {shown && (
        <p className="min-w-0 flex-1 text-xs text-muted">
          Fim de semana desde <span className="block text-base font-semibold text-ink">{shown.from}<span className="text-xs font-normal text-muted">/noite</span></span>
          {shown.occupancy}, coleta até {formatDay(shown.collectedDay)}
        </p>
      )}
      <OutboundLink href={`/ir/${link.id}?p=${pageType}&pos=bar`} className="flex-1 rounded-lg bg-accent px-4 py-3 text-center font-medium text-accent-ink">
        Ver datas no {source}
        {link.unit && `: ${link.unit}`}
      </OutboundLink>
    </div>
  );
}

function roomLabel(property: Property, l: BookingLink) {
  return property.rooms.find((r) => r.slug === l.roomType)?.name ?? l.roomType;
}

/**
 * Bloco "Onde reservar": Booking > Airbnb (ADR-0028). Todo clique passa por /ir/.
 * Se a hospedagem só tem anúncio por quarto, ele vira o botão principal, com o quarto no rótulo.
 * Várias casas com anúncio próprio (ADR-0029) ficam juntas embaixo dos botões, só com o nome de cada uma.
 */
export function ChannelButtons({ property, pageType }: { property: Property; pageType: PageType }) {
  const all = outboundLinks(property);
  if (all.primary.length === 0) return null;
  const [primary, secondary] = [all.primary.filter((l) => !l.unit), all.secondary.filter((l) => !l.unit)];
  const units = [...all.primary, ...all.secondary].filter((l) => l.unit);
  const roomName = (l: BookingLink) => roomLabel(property, l);
  return (
    <div className="space-y-3">
      {primary.length > 0 && <ul className="space-y-2">
        {primary.map((l, i) => (
          <li key={l.id}>
            <OutboundLink
              href={`/ir/${l.id}?p=${pageType}&pos=${l.roomType ? "room" : i + 1}`}
              className={
                i === 0
                  ? "block rounded-lg bg-accent px-4 py-3 text-center font-medium text-accent-ink"
                  : "block rounded-lg border border-line bg-paper px-4 py-3 text-center font-medium text-ink"
              }
            >
              {CHANNEL_LABEL[l.channel]}
              {l.roomType && `: quarto ${roomName(l)}`}
            </OutboundLink>
          </li>
        ))}
      </ul>}
      {[...new Set(units.map((l) => l.channel))].map((channel) => (
        <div key={channel}>
          <p className="text-sm text-muted" id={`unidades-${channel}`}>{CHANNEL_LABEL[channel]}, por unidade:</p>
          <ul className="mt-2 grid grid-cols-2 gap-2 text-sm" aria-labelledby={`unidades-${channel}`}>
            {units.filter((l) => l.channel === channel).map((l) => (
              <li key={l.id}>
                <OutboundLink href={`/ir/${l.id}?p=${pageType}&pos=room`} className="flex min-h-11 items-center justify-center rounded-lg border border-line bg-paper px-2 py-2 text-center text-ink underline">
                  <span className="sr-only">{CHANNEL_LABEL[channel]}: </span>
                  {l.unit}
                </OutboundLink>
              </li>
            ))}
          </ul>
        </div>
      ))}
      {secondary.length > 0 && (
        <ul className="space-y-1 text-sm">
          {secondary.map((l) => (
            <li key={l.id}>
              <OutboundLink href={`/ir/${l.id}?p=${pageType}&pos=room`} className="underline">
                {CHANNEL_LABEL[l.channel]}: {roomName(l)}
              </OutboundLink>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Bloco da ficha: uma nota por anúncio e a do Google Maps, cada uma com a fonte e a data (ADR-0017, ADR-0033). */
export function RatingsSection({ property }: { property: Property }) {
  const rs = ratingsOf(property);
  const google = property.google;
  if (!rs.length && !google) return null;
  const cards = rs.length + (google ? 1 : 0);
  return (
    <section className="space-y-3">
      <h2 className="font-serif text-2xl font-semibold">Notas dos hóspedes</h2>
      <ul className={`grid items-start gap-3 ${cards > 1 ? "sm:grid-cols-2" : ""}`}>
        {rs.map(({ rating, label }) => (
          <li key={rating.linkId} className="rounded-xl border border-line bg-paper p-5">
            <p className="text-sm text-muted">{label}</p>
            <p>
              <span className="text-3xl font-semibold text-ink">{formatScore(rating)}</span>
              <span className="text-muted"> de {rating.scale}</span>
            </p>
            <p className="text-sm text-muted">{plural(rating.reviewCount, "avaliação", "avaliações")}</p>
            {rating.subscores && rating.subscores.length > 0 && (
              // Uma nota só: as notas por tema em duas colunas; mais de uma, uma coluna em cada.
              <dl className={`mt-4 grid gap-x-8 gap-y-3 text-sm ${cards === 1 ? "sm:grid-cols-2" : ""}`}>
                {rating.subscores.map((s) => (
                  <div key={s.key}>
                    <div className="flex justify-between gap-2">
                      <dt>{s.label}</dt>
                      <dd className="font-medium tabular-nums">{formatScore({ score: s.score, scale: rating.scale })}</dd>
                    </div>
                    <div aria-hidden className="mt-1 h-1.5 overflow-hidden rounded-full bg-accent-soft">
                      <div className="h-full rounded-full bg-ink" style={{ width: `${Math.min(100, (s.score / rating.scale) * 100)}%` }} />
                    </div>
                  </div>
                ))}
              </dl>
            )}
            <p className="mt-3 text-xs text-muted">
              Lida no {SOURCE_NAME[rating.channel]} em {formatDate(rating.observedAt)}
            </p>
          </li>
        ))}
        {google && (
          <li className="rounded-xl border border-line bg-paper p-5">
            <p className="text-sm text-muted">Google Maps</p>
            <p>
              <span className="text-3xl font-semibold text-ink">{formatScore({ score: google.score, scale: 5 })}</span>
              <span className="text-muted"> de 5</span>
            </p>
            <p className="text-sm text-muted">{reviewCount(google.reviewCount)}</p>
            <p className="mt-3 text-xs text-muted">
              Lida no Google Maps em {formatDate(google.observedAt)}
              {!property.links.some((l) => l.channel === "booking") && ". Vale para a hospedagem inteira, não só para o quarto deste anúncio."}
            </p>
          </li>
        )}
      </ul>
      <p className="text-xs text-muted">Cada plataforma usa a sua escala e as suas avaliações. Por isso as notas aparecem separadas.</p>
    </section>
  );
}

function ThemeList({ title, themes, icon: Icon }: { title: string; themes: string[]; icon: LucideIcon }) {
  if (!themes.length) return null;
  return (
    <div>
      <h3 className="font-semibold">{title}</h3>
      <ul className="mt-2 space-y-2">
        {themes.map((t) => (
          <li key={t} className="flex items-start gap-2">
            <Icon aria-hidden className="mt-1 size-4 shrink-0 text-accent" strokeWidth={2} />
            {t}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function PropertyDescription({ property }: { property: Pick<Property, "summary" | "description"> }) {
  const { summary, description } = property;
  if (summary) return <p className="text-lg">{summary}</p>;
  if (!description) return null;
  const paragraphs = descriptionParagraphs(description.text);
  if (!paragraphs.length) return null;

  return (
    <section aria-label="Descrição da hospedagem" className="max-w-[40rem] space-y-4 text-lg leading-relaxed text-pretty">
      {paragraphs.map((paragraph, i) => <p key={i}>{paragraph}</p>)}
      <p className="text-xs leading-relaxed text-balance text-muted">
        Descrição baseada nos anúncios da hospedagem.{" "}
        <Link href="/como-medimos#descricao" className="scroll-mb-28 py-1.5 font-semibold whitespace-nowrap text-accent underline underline-offset-2 focus-visible:outline-offset-2">
          Como fazemos<span className="sr-only"> a descrição da hospedagem</span>
        </Link>
      </p>
    </section>
  );
}

/** Resumo dos comentários do Google Maps escrito por IA e conferido por regras (ADR-0033). */
export function ReviewSummarySection({ property }: { property: Property }) {
  const google = property.google;
  const s = google?.summary;
  if (!google || !s) return null;
  return (
    <section className="space-y-3">
      <h2 className="font-serif text-2xl font-semibold">O que dizem os hóspedes no Google Maps</h2>
      <div className="space-y-5 rounded-xl border border-line bg-paper p-5">
        <p>{s.text}</p>
        {(s.praises.length > 0 || s.concerns.length > 0) && (
          <div className="grid gap-5 sm:grid-cols-2">
            <ThemeList title="Hóspedes elogiam" themes={s.praises} icon={ThumbsUp} />
            <ThemeList title="Pontos de atenção" themes={s.concerns} icon={TriangleAlert} />
          </div>
        )}
        <p className="text-xs text-muted">
          Resumo feito por IA em {formatDate(s.generatedAt)}, a partir de {plural(s.reviewsRead, "comentário recente", "comentários recentes")} do Google Maps. Cada ponto aparece em pelo menos 3 comentários.{" "}
          <Link href="/como-medimos#avaliacoes" className="underline">Como fazemos</Link>
        </p>
      </div>
    </section>
  );
}

/** Nota do guia: as partes, a régua da cidade e o que pesou nas comodidades (ADR-0034). */
export function GuideScoreSection({ property, destinationName }: { property: Property; destinationName: string }) {
  const g = property.guideScore;
  if (!g) return null;
  return (
    <section id="nota-do-guia" className="scroll-mt-6 space-y-3">
      <h2 className="font-serif text-2xl font-semibold">Nota do guia</h2>
      <div className="space-y-5 rounded-xl border border-line bg-paper p-5">
        <p>
          <span className="text-3xl font-semibold text-ink">{formatGuideScore(g.score)}</span>
          <span className="text-muted"> de 10</span>
          <span className="ml-4 text-lg font-semibold text-ink">{g.position}º lugar</span>
          <span className="text-muted"> de {g.ranked}</span>
        </p>
        <p>
          {property.name.trim()} está em {g.position}º lugar entre as {g.ranked} {GROUP_TEXT[g.group]} de {destinationName} com nota do guia, com {formatGuideScore(g.score)} de 10. A régua são as {g.comparedWith} {GROUP_TEXT[g.group]} publicadas aqui. A nota vai de 5 a 10, e 7,5 é o meio da cidade.
        </p>
        <dl className="grid gap-x-8 gap-y-4 text-sm sm:grid-cols-2">
          {g.parts.map((p) => (
            <div key={p.key}>
              <div className="flex justify-between gap-2">
                <dt>
                  {guidePartLabel(p)} <span className="text-muted">({p.weight}%)</span>
                </dt>
                <dd className="font-medium tabular-nums">{formatGuideScore(p.score)}</dd>
              </div>
              <div aria-hidden className="mt-1 h-1.5 overflow-hidden rounded-full bg-accent-soft">
                <div className="h-full rounded-full bg-ink" style={{ width: `${guidePosition(p.score)}%` }} />
              </div>
              <p className="mt-1 text-xs text-muted">{guidePartText(p)}</p>
            </div>
          ))}
        </dl>
        {g.missing && (
          <p className="text-sm">
            <span className="font-medium">A maioria tem, e o anúncio desta não informa:</span> {g.missing.join(", ")}.
          </p>
        )}
        {g.uncommon && (
          <p className="text-sm">
            <span className="font-medium">Poucas têm, e esta tem:</span> {g.uncommon.join(", ")}.
          </p>
        )}
        <p className="text-xs text-muted">
          Cada parte é a posição desta hospedagem entre as comparadas, não a nota da plataforma. Pagamento não muda a nota.{" "}
          <Link href="/como-medimos#nota-do-guia" className="underline">Como calculamos</Link>
          {g.ranked >= RANKING_MIN && (
            <>
              {" · "}
              <Link href="/ranking" className="underline">Ver o ranking</Link>
            </>
          )}
        </p>
      </div>
    </section>
  );
}

/** Atributo da hospedagem pronto para a ficha: rótulo, estado e, se houver, o valor por extenso. */
export interface FactRow {
  key: string;
  label: string;
  state: AttributeValue["state"];
  /** Valor de atributo de lista ("Vaga na propriedade"); ausente em sim/não. */
  value?: string;
}

const KEY_ICONS: Record<string, LucideIcon> = { wifi: Wifi, estacionamento: SquareParking, piscina: Waves, cafe: Coffee, ar: AirVent, cozinha: CookingPot };

const FACT_ORDER: Record<AttributeValue["state"], number> = { yes: 0, no: 1, not_applicable: 2, unknown: 3 };

function FactItem({ fact }: { fact: FactRow }) {
  const yes = fact.state === "yes";
  const Icon = yes ? Check : fact.state === "unknown" ? CircleHelp : X;
  // "Não" e "a confirmar" por extenso: desconhecido nunca vira "não" (regra 2).
  const detail = yes ? fact.value : fact.state === "no" ? "Não" : fact.state === "not_applicable" ? "Não se aplica" : "A confirmar";
  return (
    <li className="flex items-start gap-3">
      <span
        className={`mt-0.5 grid size-6 shrink-0 place-items-center rounded-full ${yes ? "bg-accent text-accent-ink" : "border border-line text-muted"}`}
        aria-hidden
      >
        <Icon className="size-3.5" strokeWidth={2.5} />
      </span>
      <span className={yes ? "" : "text-muted"}>
        {fact.label}
        {detail && <span className="block text-sm text-muted">{detail}</span>}
      </span>
    </li>
  );
}

/**
 * "Estrutura e comodidades": em cima, os atributos da hospedagem (fatos com evidência, os mesmos dos
 * filtros), o que tem primeiro e o que falta confirmar no fim; embaixo, a lista dos anúncios somada
 * (ADR-0017), que não é fato conferido.
 */
export function FacilitiesSection({ property, facts, shown = [] }: { property: Property; facts: FactRow[]; shown?: string[] }) {
  const summary = amenitySummaryOf(property);
  if (!facts.length && !summary) return null;
  // O que já está nos destaques do topo ou nos fatos confirmados logo acima não se repete em "Principais".
  const above = [...shown, ...facts.filter((f) => f.state === "yes").map((f) => f.label)];
  const main = summary ? keyAmenities(summary, above) : [];
  const sorted = [...facts].sort((a, b) => FACT_ORDER[a.state] - FACT_ORDER[b.state]);
  return (
    <section className="space-y-3">
      <h2 className="font-serif text-2xl font-semibold">Estrutura e comodidades</h2>
      <div className="divide-y divide-line rounded-xl border border-line bg-paper">
        {sorted.length > 0 && (
          <ul className="grid gap-x-10 gap-y-4 p-5 sm:grid-cols-2">
            {sorted.map((f) => (
              <FactItem key={f.key} fact={f} />
            ))}
          </ul>
        )}
        {summary && (
          <div className="space-y-6 p-5">
            {main.length > 0 && (
              <div>
                <h3 className="font-semibold">Principais</h3>
                <ul className="mt-3 flex flex-wrap gap-x-6 gap-y-3">
                  {main.map(({ key, label }) => {
                    const Icon = KEY_ICONS[key] ?? Check;
                    return (
                      <li key={key} className="flex items-center gap-2">
                        <Icon aria-hidden className="size-5 text-accent" strokeWidth={1.75} />
                        {label}
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
            <AmenityList summary={summary} />
          </div>
        )}
      </div>
    </section>
  );
}

/** "03 a 08/01", "28/12 a 03/01" ou "22/12", de dois dias dd/mm. */
function dayRange(from: string, to: string): string {
  if (from === to) return from;
  const [d1, m1] = from.split("/");
  const [d2, m2] = to.split("/");
  return m1 === m2 ? `${d1} a ${d2}/${m2}` : `${from} a ${to}`;
}

/**
 * Faixas na ordem de exibição: primeiro a da hospedagem inteira com fim de semana (a do topo do card). As
 * das casas com anúncio próprio ficam em "Quanto custa" (`splitUnitRanges`).
 */
function orderedRanges(property: Property) {
  const all = splitUnitRanges(property).main;
  const first = all.find(({ range, part }) => !part && range.weekend) ?? all.find(({ range }) => range.weekend ?? range.weekday);
  return first ? [first, ...all.filter((x) => x !== first)] : [];
}

/**
 * Preço de "Onde reservar" (ADR-0027): uma faixa por anúncio e ocupação, a primeira em destaque, nunca
 * juntando Booking e Airbnb. Fim de semana no topo quando houver; dia de semana numa linha embaixo; o
 * nível como etiqueta. A fonte e a coleta ficam na nota do card (`PriceNotes`).
 */
export function PriceSummary({ property, destinationName, neighbor }: { property: Property; destinationName: string; /** Hospedagem de região vizinha: não fica na cidade. */ neighbor: boolean }) {
  const rs = orderedRanges(property);
  if (!rs.length) return null;
  return (
    <div className="space-y-3">
      {rs.map(({ range: r, part }, i) => {
        const band = r.weekend ?? r.weekday!;
        const level = levelOf(property, r);
        const what = `${r.weekend ? "Fim de semana" : "Dia de semana"} no ${SOURCE_NAME[r.channel]}${part ? `, ${part}` : ""} · ${occupancyLabel(r)}`;
        return (
          <div key={`${r.linkId}|${r.adults}|${r.children}`} className={i > 0 ? "border-t border-line pt-3" : ""}>
            <p>
              <span className={i === 0 ? "text-2xl font-semibold text-ink" : "text-lg font-semibold text-ink"}>{bandText(band)}</span>
              <span className="text-muted"> /noite</span>
            </p>
            <p className="text-sm text-muted">{what}</p>
            {r.weekend && r.weekday && (
              <p className="text-sm text-muted">
                Dia de semana: <span className="font-medium text-ink">{bandText(r.weekday)}</span>
              </p>
            )}
            {level && (
              <p className="mt-1.5 inline-block rounded-full bg-accent-soft px-2.5 py-0.5 text-xs font-medium text-ink">
                {levelText(level, destinationName, neighbor)}
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
}

/**
 * Nota do fim do card: de onde vem cada faixa (estadias e dias da coleta, taxas) e onde se confere o preço
 * final. Com mais de uma faixa, cada linha leva a plataforma.
 */
export function PriceNotes({ property, sources }: { property: Property; sources?: string }) {
  const rs = orderedRanges(property);
  const many = rs.length > 1;
  return (
    <div className="space-y-1 text-xs text-muted">
      {rs.map(({ range: r, part }) => {
        const collected = dayRange(collectedDay(r.collected.from), collectedDay(r.collected.to));
        const prefix = many ? `${SOURCE_NAME[r.channel]}${part ? `, ${part}` : ""}, ${occupancyLabel(r)}: ` : "";
        return (
          <p key={`${r.linkId}|${r.adults}|${r.children}`}>
            {prefix}
            {many ? "de " : "De "}
            {plural(r.samples, "estadia", "estadias")} de 2 noites ({dayRange(formatDay(r.stays.from), formatDay(r.stays.to))}), coletadas{" "}
            {collected.includes(" a ") ? `de ${collected}` : `em ${collected}`}. {TAXES_TEXT[r.taxesIncluded]}.
          </p>
        );
      })}
      <p>Preço final, taxas e vagas para as suas datas no {sources ?? "Booking ou no Airbnb"}.</p>
    </div>
  );
}
