import { eq, sql } from "drizzle-orm";
import { amenityAttributes, loadAmenityMap, loadAttributeDefinitions, loadDestinationGeography, type AmenityMap } from "@qe/content";
import { schema, type AnyDatabase } from "@qe/db";
import { isBookingUnitSlug, mainAnchor, minutes, neighborMunicipality, type AttributeDefinition, type AttributeMap, type DestinationConfig, type Property } from "@qe/domain";
import { assembleDestination, evidenceLabel } from "@qe/publish";
import { findCaveats } from "./caveats";
import { normalize, plainText } from "./text";
import type { DescribeInput, Fact, ListingInput } from "./types";

/** Tipo da hospedagem para texto corrido, como a ficha (`KIND_LABEL` do site), em minúsculas. */
export const KIND_TEXT: Record<Property["kind"], string> = {
  pousada: "pousada",
  hotel: "hotel",
  chale: "chalé",
  hostel: "hostel",
  casa: "casa para temporada",
};

export interface DestinationInputs {
  destinationId: string;
  /**
   * Hospedagens com coordenada, em rascunho ou publicadas, e o que a publicação mostraria delas.
   * `published`: está na versão no ar (`property.status`).
   */
  candidates: { input: DescribeInput; doc: Property; published: boolean }[];
  regionNames: string[];
  placeNames: string[];
  catalog: { key: string; label: string }[];
}

const rowsOf = <T>(r: unknown): T[] => (Array.isArray(r) ? (r as T[]) : ((r as { rows: T[] }).rows ?? []));

/** Nome do atributo para o texto: o curto do catálogo (`na_descricao.nome`) ou o rótulo. */
const writingName = (def: AttributeDefinition | undefined, key: string) => def?.writing?.name ?? def?.label ?? key;

/**
 * O que a leitura do anúncio passou a trazer com o ADR-0039 entra nas entradas como entrava antes: a
 * descrição aprovada não é refeita só por causa desses dados (decisão de 28/12/2026).
 * - Tamanho da unidade (`hospedes_max`, `quartos`, `banheiros`, `area_m2`, os atributos numéricos): fora.
 * - Vaga privativa perto: entra como "na rua ou nas proximidades", o valor que a mesma frase do Booking dava.
 * - Pets lido só nas regras da casa do Booking (sem a comodidade na lista): fora (`petsFromHouseRules`).
 * - Categoria da unidade inteira do Booking, com as camas de cada quarto: fora (`isBookingUnitSlug`).
 */
const PRE_ADR_0039_VALUE: Record<string, Record<string, string>> = { estacionamento: { privativo_proximo: "rua_ou_proximidades" } };

/**
 * O `aceita_pets` publicado veio só das regras da casa do Booking (ADR-0039). O "não" do Booking só
 * existe nas regras (antes, ele nunca dizia "não"). O "sim" vem das regras quando a lista de
 * comodidades do mesmo anúncio não fala de pets.
 */
export function petsFromHouseRules(doc: Pick<Property, "attributes" | "links" | "listingRules" | "listingAmenities">, amenityMap: AmenityMap): boolean {
  const v = doc.attributes.aceita_pets;
  if (!v || v.evidence !== evidenceLabel("booking_coleta", null)) return false;
  if (v.state === "no") return true;
  if (v.state !== "yes") return false;
  const booking = new Set(doc.links.filter((l) => l.channel === "booking").map((l) => l.id));
  if (!(doc.listingRules ?? []).some((r) => booking.has(r.linkId) && r.pets)) return false;
  const lists = (doc.listingAmenities ?? []).filter((a) => booking.has(a.linkId));
  if (!lists.length) return false;
  return !amenityAttributes(amenityMap, lists.flatMap((a) => a.groups.flatMap((g) => g.items))).has("aceita_pets");
}

function facts(map: AttributeMap, defs: Map<string, AttributeDefinition>, omit: ReadonlySet<string> = new Set()): Fact[] {
  const out: Fact[] = [];
  for (const [key, v] of Object.entries(map)) {
    if (v.state !== "yes" && v.state !== "no") continue;
    if (omit.has(key)) continue;
    const def = defs.get(key);
    if (def?.valueType === "number") continue;
    const f: Fact = { key, label: writingName(def, key), state: v.state };
    const note = v.state === "yes" ? def?.writing?.yes : def?.writing?.no;
    if (note) f.note = note;
    const single = v.state === "yes" ? def?.writing?.singleRoom?.yes : def?.writing?.singleRoom?.no;
    if (single) f.singleRoomNote = single;
    if (v.state === "yes" && v.value !== undefined) {
      const value = PRE_ADR_0039_VALUE[key]?.[String(v.value)] ?? v.value;
      const option = def?.enumValues?.find((e) => e.value === value);
      f.value = option?.label ?? String(value);
      // A forma da opção vale mais que a do atributo: é a do valor que a hospedagem tem.
      if (option?.writing) f.note = option.writing;
    }
    out.push(f);
  }
  return out.sort((a, b) => a.key.localeCompare(b.key));
}

/**
 * Grupos da lista de comodidades que ficam fora das entradas: o guia já manda deixar de fora
 * (idiomas, recepção), não ajudam a escolher (segurança do Booking: extintor, alarme) ou são de
 * terceiros e pagos (atividades: passeios, aulas, casa noturna), o que puxa invenção. "Segurança
 * doméstica", do Airbnb, fica: é onde vêm as câmeras na área externa, que o guia põe em "O que considerar".
 */
const LOW_VALUE_GROUPS = new Set(["idiomas falados", "seguranca", "servicos de recepcao", "atividades", "servicos de negocios", "negocios"]);
export const usefulGroup = (name?: string) => !name || !LOW_VALUE_GROUPS.has(normalize(name));

/**
 * Texto da última leitura de cada anúncio, dentro da validade do bruto (ADR-0018; só o `qe_worker`
 * lê `raw`). O texto fica em `payload.raw.description` (Booking: "Sobre esta acomodação"; Airbnb: a
 * descrição longa).
 */
async function listingTexts(db: AnyDatabase, linkIds: string[], now: Date): Promise<Map<string, string>> {
  if (!linkIds.length) return new Map();
  const res = await db.execute(sql`
    SELECT bl.id AS link_id, r.text
    FROM booking_link bl
    JOIN external_ref er ON er.id = bl.external_ref_id
    JOIN LATERAL (
      SELECT rr.payload->'raw'->>'description' AS text
      FROM raw.record rr
      WHERE rr.source_id = er.source_id AND rr.external_id = er.external_id
        AND rr.expires_at > ${now.toISOString()}::timestamptz
        AND coalesce(rr.payload->'raw'->>'description', '') <> ''
      ORDER BY rr.fetched_at DESC
      LIMIT 1
    ) r ON true
    WHERE bl.id IN (${sql.join(
      linkIds.map((id) => sql`${id}::uuid`),
      sql`, `,
    )})`);
  return new Map(rowsOf<{ link_id: string; text: string }>(res).map((r) => [r.link_id, plainText(r.text)]));
}

/**
 * Entradas de todas as hospedagens do destino, da mesma montagem que a publicação usa
 * (`assembleDestination`): o texto segue o que a ficha mostra. Só lê.
 */
export async function loadDestinationInputs(db: AnyDatabase, { destination, config, now }: { destination: string; config: DestinationConfig; now: Date }): Promise<DestinationInputs> {
  const [dest] = await db.select().from(schema.destination).where(eq(schema.destination.slug, destination));
  if (!dest) throw new Error(`destination "${destination}" is not in the database (run curation:sync first)`);
  // Endereço fictício da mídia: as fotos não entram nas entradas.
  const asm = await db.transaction((tx) => assembleDestination(tx, { destinationId: dest.id, config, now, mediaBaseUrl: "https://media.invalid" }));
  const defs = new Map(loadAttributeDefinitions().map((d) => [d.key, d]));
  const amenityMap = loadAmenityMap();
  const regions = new Map(asm.regions.map((r) => [r.slug, r]));
  const places = new Map(asm.places.map((p) => [p.slug, p]));
  const main = mainAnchor(config);
  const towns = config.municipalities.filter((m) => !m.region);
  const mainCity = towns.length === 1 ? towns[0]!.name : config.name;
  // Região de município vizinho: a cidade da hospedagem é a do município, não a do guia.
  const cityOf = (region: string) => neighborMunicipality(config, region)?.name ?? mainCity;
  // A frase da região só vale se trouxer a cidade da hospedagem ("na zona rural de Tiradentes").
  const phrases = new Map(
    (loadDestinationGeography(destination)?.regions ?? []).filter((r) => r.phrase && normalize(r.phrase).includes(normalize(cityOf(r.slug)))).map((r) => [r.slug, r.phrase!]),
  );

  const docs = [...asm.docs.values()];
  const publishedIds = new Set(asm.properties.filter((p) => p.status === "published").map((p) => p.id));
  const texts = await listingTexts(
    db,
    docs.flatMap((d) => d.links.filter((l) => l.channel === "booking" || l.channel === "airbnb").map((l) => l.id)),
    now,
  );

  const candidates = docs
    .sort((a, b) => a.slug.localeCompare(b.slug))
    .map((doc) => {
      const listings: ListingInput[] = [];
      for (const l of doc.links) {
        if (l.channel !== "booking" && l.channel !== "airbnb") continue;
        const groups = (doc.listingAmenities ?? []).filter((a) => a.linkId === l.id).flatMap((a) => a.groups).filter((g) => usefulGroup(g.name));
        const amenities = groups.flatMap((g) => g.items);
        const text = texts.get(l.id);
        if (!text && !amenities.length) continue;
        const room = l.roomType ? doc.rooms.find((r) => r.slug === l.roomType)?.name : undefined;
        const amenityGroups = groups.filter((g) => g.items.length).map((g) => ({ ...(g.name ? { name: g.name } : {}), items: [...new Set(g.items)] }));
        listings.push({ channel: l.channel, ...(room ? { room } : {}), ...(l.unit ? { unit: l.unit } : {}), ...(text ? { text } : {}), amenities: [...new Set(amenities)], amenityGroups });
      }
      const region = regions.get(doc.region);
      const walks = doc.measurements
        .filter((m) => m.mode === "walk" && m.state === "yes" && !m.target.rule && m.durationS !== undefined && places.has(m.target.place))
        .map((m) => {
          const p = places.get(m.target.place)!;
          return {
            place: p.slug,
            name: p.name,
            ...(p.article ? { article: p.article } : {}),
            minutes: minutes(m.durationS!),
            main: p.slug === main,
          };
        })
        .sort((a, b) => Number(b.main) - Number(a.main) || a.minutes - b.minutes || a.place.localeCompare(b.place));
      const input: DescribeInput = {
        propertyId: doc.id,
        slug: doc.slug,
        name: doc.name,
        kind: KIND_TEXT[doc.kind],
        ...(region ? { region: { slug: region.slug, name: region.name, kind: region.kind, ...(phrases.has(region.slug) ? { phrase: phrases.get(region.slug)! } : {}) } } : {}),
        city: cityOf(doc.region),
        locationPrecision: doc.locationPrecision,
        facts: facts(doc.attributes, defs, petsFromHouseRules(doc, amenityMap) ? new Set(["aceita_pets"]) : undefined),
        rooms: doc.rooms.filter((r) => !isBookingUnitSlug(r.slug)).map((r) => ({
          name: r.name,
          ...(r.capacityAdults !== undefined ? { capacityAdults: r.capacityAdults } : {}),
          ...(r.beds ? { beds: r.beds } : {}),
          ...(r.access ? { access: r.access } : {}),
          facts: facts(r.attributes, defs),
        })),
        services: doc.services.map((s) => ({ key: s.service, label: defs.get(s.service)?.label ?? s.service, included: s.included, providedBy: s.providedBy })),
        walks,
        listings,
      };
      const caveats = findCaveats(listings);
      if (caveats.length) input.caveats = caveats;
      return { input, doc, published: publishedIds.has(doc.id) };
    });

  return {
    destinationId: dest.id,
    candidates,
    // Sem as vizinhas: o texto de uma hospedagem da cidade pode citar a vila ("no caminho de Bichinho").
    regionNames: asm.regions.filter((r) => !neighborMunicipality(config, r.slug)).map((r) => r.name),
    placeNames: asm.places.map((p) => p.name),
    catalog: [...defs.values()].filter((d) => d.scope === "property" || d.scope === "room_type" || d.scope === "location").map((d) => ({ key: d.key, label: writingName(d, d.key) })),
  };
}

const byText = (a: string, b: string) => a.localeCompare(b);
const sorted = (xs: string[]) => [...xs].sort(byText);
/** Espaços e quebras de linha não mudam o que o anúncio diz. */
const squeeze = (s: string) => s.replace(/\s+/g, " ").trim();

/**
 * Entradas sem o que não muda o conteúdo, só para o hash: ordem das listas (comodidades, grupos,
 * anúncios, quartos, serviços, ressalvas) e espaços do texto. O modelo recebe as entradas como vieram.
 */
function canonicalInput(input: DescribeInput) {
  return {
    ...input,
    propertyId: undefined,
    rooms: [...input.rooms].sort((a, b) => byText(a.name, b.name)),
    services: [...input.services].sort((a, b) => byText(a.key, b.key)),
    listings: input.listings
      .map((l) => ({
        ...l,
        ...(l.text !== undefined ? { text: squeeze(l.text) } : {}),
        amenities: sorted(l.amenities),
        ...(l.amenityGroups ? { amenityGroups: l.amenityGroups.map((g) => ({ ...g, items: sorted(g.items) })).sort((a, b) => byText(a.name ?? "", b.name ?? "")) } : {}),
      }))
      .sort((a, b) => byText(`${a.channel}/${a.room ?? ""}/${a.unit ?? ""}`, `${b.channel}/${b.room ?? ""}/${b.unit ?? ""}`)),
    ...(input.caveats ? { caveats: [...input.caveats].sort((a, b) => byText(`${a.channel}/${a.source}/${a.quote}`, `${b.channel}/${b.source}/${b.quote}`)) } : {}),
  };
}

/**
 * Hash das entradas: mudou um fato, uma medição, o texto ou a lista de um anúncio, a descrição é
 * refeita. A mesma lista em outra ordem, ou o mesmo texto com outros espaços, não paga outra escrita.
 */
export const inputHashOf = (input: DescribeInput, hash: (v: unknown) => string) => hash(canonicalInput(input));
