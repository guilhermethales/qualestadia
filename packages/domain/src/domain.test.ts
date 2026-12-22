import { describe, expect, it } from "vitest";
import {
  applyCriteria,
  catalogAsOf,
  defaultSort,
  mainAnchor,
  describeRoomAttribute,
  effectiveMeasurement,
  evaluate,
  filterStateToCriteria,
  isBookable,
  formatDrive,
  formatWalk,
  isAirbnbOnly,
  isLinkCurrent,
  isNotApplicable,
  isOutboundAllowed,
  channelUrlProblem,
  orderedChannels,
  roomChannels,
  parseFilterParams,
  publishGate,
  slopeClass,
  withCurrentListingData,
  isQuoteCurrent,
  isRatingShown,
  quoteValidUntil,
  type BookingLink,
  type ListingRating,
  type PriceQuote,
  type Measurement,
  type DestinationConfig,
  type Property,
  type RoomType,
  type AttributeMap,
} from "./index";

const base: Property = {
  id: "00000000-0000-4000-8000-000000000001",
  slug: "p",
  name: "P",
  kind: "pousada",
  region: "centro",
  status: "published",
  isDemo: true,
  lat: 0,
  lng: 0,
  locationPrecision: "entrance",
  summary: "",
  highlights: [],
  attributes: {},
  rooms: [],
  services: [],
  measurements: [],
  links: [],
  media: [],
  updatedAt: "2026-12-18",
};

const mk = (p: Partial<Property>): Property => ({ ...base, ...p });

const walk = (place: string, min: number, method: "manual" | "route_osm" | "straight_line" = "route_osm") => ({
  target: { place },
  mode: "walk" as const,
  method,
  state: "yes" as const,
  durationS: min * 60,
  computedAt: "2026-12-10",
});

const config: DestinationConfig = {
  slug: "t",
  name: "T",
  municipalities: [],
  slope: { flatMaxPct: 5, gentleMaxPct: 10 },
  anchors: ["largo"],
  filters: [
    { key: "banheira_hidromassagem", slug: "hidro", label: "Hidro", group: "quarto", scope: "room_type", kind: "toggle" },
    {
      key: "estacionamento",
      slug: "estacionamento",
      label: "Estacionamento",
      group: "carro",
      scope: "location",
      kind: "enum_multi",
      options: [
        { value: "na_propriedade", label: "No local", slug: "vaga-no-local" },
        { value: "rua_facil", label: "Rua fácil", slug: "rua-facil" },
      ],
    },
  ],
  walkFilters: [{ anchor: "largo", optionsMin: [5, 10, 15] }],
  landings: [],
  rules: [],
  publishMinimum: { photos: 1, channels: 1, requiredAttributes: ["estacionamento"] },
};

describe("critérios", () => {
  it("unknown e not_applicable nunca satisfazem", () => {
    const p = mk({ attributes: { a: { state: "unknown" }, b: { state: "not_applicable" } } });
    expect(evaluate(p, { attribute: "a" })).toBe(false);
    expect(evaluate(p, { attribute: "a", state: "no" })).toBe(false);
    expect(evaluate(p, { attribute: "b" })).toBe(false);
  });

  it("linha reta nunca conta como tempo a pé; manual sobrepõe rota", () => {
    const onlyStraight = mk({ measurements: [walk("largo", 3, "straight_line")] });
    expect(evaluate(onlyStraight, { walkTime: { anchor: "largo", maxMin: 10 } })).toBe(false);
    const both = mk({ measurements: [walk("largo", 8), walk("largo", 14, "manual")] });
    expect(evaluate(both, { walkTime: { anchor: "largo", maxMin: 10 } })).toBe(false);
  });

  it("seleção hidro ≤ 15 min ordena por tempo", () => {
    const hidro = { banheira_hidromassagem: { state: "yes" as const } };
    const a = mk({ slug: "a", name: "A", rooms: [{ slug: "l", name: "Luxo", capacityAdults: 2, attributes: hidro }], measurements: [walk("largo", 12)] });
    const b = mk({ slug: "b", name: "B", rooms: [{ slug: "l", name: "Luxo", capacityAdults: 2, attributes: hidro }], measurements: [walk("largo", 4)] });
    const c = mk({ slug: "c", name: "C", rooms: [{ slug: "l", name: "Luxo", capacityAdults: 2, attributes: hidro }], measurements: [walk("largo", 20)] });
    const out = applyCriteria(
      [a, b, c],
      { all: [{ roomAttribute: "banheira_hidromassagem" }, { walkTime: { anchor: "largo", maxMin: 15 } }] },
      { walkTime: "largo" },
    );
    expect(out.map((p) => p.slug)).toEqual(["b", "a"]);
  });

  it("filtros de URL: normaliza, ignora tokens desconhecidos e combina opções do mesmo filtro com OU", () => {
    const s = parseFilterParams(config, { f: "rua-facil,xyz,hidro,vaga-no-local", ate: "10" });
    expect(s).toEqual({ tokens: ["hidro", "rua-facil", "vaga-no-local"], walkMax: 10 });
    expect(filterStateToCriteria(config, s)).toEqual({
      all: [
        { roomAttribute: "banheira_hidromassagem", state: "yes" },
        { any: [
          { attribute: "estacionamento", state: "yes", value: "rua_facil" },
          { attribute: "estacionamento", state: "yes", value: "na_propriedade" },
        ] },
        { walkTime: { anchor: "largo", maxMin: 10 } },
      ],
    });
    expect(parseFilterParams(config, { ate: "7" }).walkMax).toBeUndefined();
  });
});

describe("regras de exibição e publicação", () => {
  const room = (name: string, state?: "yes" | "no" | "unknown"): RoomType => ({
    slug: name.toLowerCase(),
    name,
    capacityAdults: 2,
    attributes: state ? { banheira_hidromassagem: { state } } : ({} as AttributeMap),
  });

  it("'só no quarto Luxo' exige estados conhecidos nas outras categorias", () => {
    const certo = mk({ rooms: [room("Standard", "no"), room("Superior", "no"), room("Luxo", "yes")] });
    expect(describeRoomAttribute(certo, "banheira_hidromassagem", "Hidro")).toBe("Hidro só no quarto Luxo");
    const incerto = mk({ rooms: [room("Standard", "no"), room("Superior"), room("Luxo", "yes")] });
    expect(describeRoomAttribute(incerto, "banheira_hidromassagem", "Hidro")).toBe("Hidro no quarto Luxo");
  });

  it("portão bloqueia sem canal e com atributo obrigatório desconhecido", () => {
    const fails = publishGate(mk({ media: [{ src: "x", alt: "", width: 1, height: 1, license: "demo" }] }), config);
    expect(fails.map((f) => f.reason)).toEqual(["few_channels", "required_attribute_unknown"]);
  });

  it("localização aproximada publica sem tempo a pé; sem coordenada não publica (ADR-0019)", () => {
    const media = [1, 2, 3].map(() => ({ src: "x", alt: "", width: 1, height: 1, license: "demo" as const }));
    const links = [{ id: "l", channel: "booking" as const, url: "https://www.booking.com/x", status: "ok" as const, verifiedAt: "2026-12-18" }];
    const ok = { media, links, attributes: { estacionamento: { state: "yes" as const } } as AttributeMap };
    const approx = mk({ ...ok, locationPrecision: "approx", measurements: [walk("largo", 5, "manual")] });
    expect(publishGate(approx, config).map((f) => f.reason)).not.toContain("location_unknown");
    expect(effectiveMeasurement(approx, { place: "largo" }, "walk")).toBeUndefined();
    expect(publishGate(mk({ ...ok, locationPrecision: "unknown" }), config).map((f) => f.reason)).toContain("location_unknown");
    expect(effectiveMeasurement(mk({ locationPrecision: "listing", measurements: [walk("largo", 5)] }), { place: "largo" }, "walk")?.durationS).toBe(300);
  });

  it("faixas de inclinação", () => {
    expect(slopeClass(3, config.slope)).toBe("flat");
    expect(slopeClass(8, config.slope)).toBe("gentle");
    expect(slopeClass(14, config.slope)).toBe("steep");
  });
});

describe("canais de saída (ADR-0028)", () => {
  const link = (channel: BookingLink["channel"], extra: Partial<BookingLink> = {}): BookingLink => ({
    id: `lnk_${channel}`,
    channel,
    url: `https://example.com/${channel}`,
    verifiedAt: "2026-12-18",
    status: "ok",
    ...extra,
  });

  it("só Booking e Airbnb aparecem, nessa ordem; site oficial fica guardado mas oculto", () => {
    const p = mk({ links: [link("official_site"), link("airbnb"), link("booking_engine"), link("booking")] });
    expect(orderedChannels(p).map((l) => l.channel)).toEqual(["booking", "airbnb"]);
    expect(isOutboundAllowed(link("official_site"))).toBe(false);
    expect(isOutboundAllowed(link("booking", { status: "broken" }))).toBe(false);
  });

  it("portão só conta canais habilitados", () => {
    const media = [1, 2, 3].map(() => ({ src: "x", alt: "x", width: 1, height: 1, license: "demo" as const }));
    const attributes = { estacionamento: { state: "yes" as const, value: "na_propriedade" } };
    const soSite = mk({ media, attributes, links: [link("official_site")] });
    expect(publishGate(soSite, config).map((f) => f.reason)).toEqual(["few_channels"]);
    const comBooking = mk({ media, attributes, links: [link("official_site"), link("booking")] });
    expect(publishGate(comBooking, config)).toEqual([]);
  });

  it("'só no Airbnb' vem dos links, não da precisão da localização", () => {
    // Anúncio do Booking sem pino: a ficha fica aproximada, mas não está só no Airbnb.
    expect(isAirbnbOnly(mk({ locationPrecision: "approx", links: [link("booking")] }))).toBe(false);
    expect(isAirbnbOnly(mk({ locationPrecision: "approx", links: [link("airbnb"), link("booking")] }))).toBe(false);
    expect(isAirbnbOnly(mk({ locationPrecision: "approx", links: [link("airbnb")] }))).toBe(true);
    // Link do Booking quebrado não conta; sem nenhum link válido, não dá para afirmar.
    expect(isAirbnbOnly(mk({ links: [link("airbnb"), link("booking", { status: "broken" })] }))).toBe(true);
    expect(isAirbnbOnly(mk({ links: [link("airbnb", { status: "broken" })] }))).toBe(false);
  });
});

describe("validade dos links (ADR-0017)", () => {
  const link = (verifiedAt: string, extra: Partial<BookingLink> = {}): BookingLink => ({
    id: "lnk_b",
    channel: "booking",
    url: "https://example.com/b",
    verifiedAt,
    status: "ok",
    ...extra,
  });
  const asOf = new Date("2026-12-18T12:00:00Z");

  it("vale até 14 dias depois da última verificação bem-sucedida", () => {
    expect(isLinkCurrent(link("2026-12-04"), asOf)).toBe(true);
    expect(isLinkCurrent(link("2026-12-03"), asOf)).toBe(false);
  });

  it("link `ok` vencido vira `expired`: some dos botões e não conta no portão", () => {
    const media = [1, 2, 3].map(() => ({ src: "x", alt: "x", width: 1, height: 1, license: "demo" as const }));
    const attributes = { estacionamento: { state: "yes" as const, value: "na_propriedade" } };
    const p = withCurrentListingData(mk({ media, attributes, links: [link("2026-11-01")] }), asOf);
    expect(p.links[0]!.status).toBe("expired");
    expect(isOutboundAllowed(p.links[0]!)).toBe(false);
    expect(orderedChannels(p)).toEqual([]);
    expect(publishGate(p, config).map((f) => f.reason)).toEqual(["few_channels"]);
  });

  it("não mexe em links quebrados nem nos que estão em dia", () => {
    const p = mk({ links: [link("2026-11-01", { id: "lnk_x", status: "broken" }), link("2026-12-10")] });
    expect(withCurrentListingData(p, asOf)).toBe(p);
  });

  it("dados fictícios usam a data de geração; dados reais, o relógio", () => {
    const now = new Date("2027-03-01T00:00:00Z");
    expect(catalogAsOf({ isDemo: true, generatedAt: "2026-12-18" }, now).toISOString()).toBe("2026-12-18T12:00:00.000Z");
    expect(catalogAsOf({ isDemo: false, generatedAt: "2026-12-18" }, now)).toBe(now);
  });
});

describe("validade de notas e cotações (ADR-0017, ADR-0027)", () => {
  const asOf = new Date("2026-12-18T12:00:00Z");
  const link: BookingLink = { id: "lnk_b", channel: "booking", url: "https://example.com/b", verifiedAt: "2026-12-17", status: "ok" };
  const rating = (extra: Partial<ListingRating> = {}): ListingRating => ({
    linkId: "lnk_b",
    channel: "booking",
    score: 9.2,
    scale: 10,
    reviewCount: 30,
    observedAt: "2026-12-17",
    ...extra,
  });
  const quote = (extra: Partial<PriceQuote> = {}): PriceQuote => ({
    linkId: "lnk_b",
    channel: "booking",
    checkin: "2027-01-15",
    checkout: "2027-01-17",
    adults: 2,
    amountMin: 98_000,
    per: "total",
    currency: "BRL",
    taxesIncluded: "yes",
    collectedAt: "2026-12-18T09:00:00.000Z",
    validUntil: "2026-12-20T09:00:00.000Z",
    ...extra,
  });

  it("nota: pelo menos 5 avaliações e leitura do anúncio há até 14 dias", () => {
    expect(isRatingShown(rating(), asOf)).toBe(true);
    expect(isRatingShown(rating({ reviewCount: 4 }), asOf)).toBe(false);
    expect(isRatingShown(rating({ observedAt: "2026-12-04" }), asOf)).toBe(true);
    expect(isRatingShown(rating({ observedAt: "2026-12-03" }), asOf)).toBe(false);
  });

  it("cotação vale 48 h depois da coleta e nunca depois do check-in (meia-noite de Brasília)", () => {
    expect(quoteValidUntil(new Date("2026-12-18T09:00:00Z"), "2027-01-15").toISOString()).toBe("2026-12-20T09:00:00.000Z");
    expect(quoteValidUntil(new Date("2026-12-18T09:00:00Z"), "2026-12-19").toISOString()).toBe("2026-12-19T03:00:00.000Z");
    expect(isQuoteCurrent(quote(), asOf)).toBe(true);
    expect(isQuoteCurrent(quote(), new Date("2026-12-20T09:00:00Z"))).toBe(false);
  });

  it("nota e cotação saem com o link vencido ou com a própria validade vencida", () => {
    const p = mk({ links: [link], ratings: [rating()], priceQuotes: [quote()] });
    expect(withCurrentListingData(p, asOf)).toBe(p);

    const linkExpired = withCurrentListingData(mk({ ...p, links: [{ ...link, verifiedAt: "2026-11-01" }] }), asOf);
    expect(linkExpired.links[0]!.status).toBe("expired");
    expect(linkExpired.ratings).toBeUndefined();
    expect(linkExpired.priceQuotes).toBeUndefined();

    const later = withCurrentListingData(p, new Date("2026-12-21T12:00:00Z"));
    expect(later.priceQuotes).toBeUndefined();
    expect(later.ratings).toHaveLength(1);
  });
});

describe("link só por quarto", () => {
  it("conta no portão e é exibível (vira o botão principal na ficha)", () => {
    const media = [1, 2, 3].map(() => ({ src: "x", alt: "x", width: 1, height: 1, license: "demo" as const }));
    const attributes = { estacionamento: { state: "yes" as const, value: "na_propriedade" } };
    const roomLink: BookingLink = {
      id: "lnk_luxo",
      channel: "airbnb",
      url: "https://example.com/luxo",
      roomType: "luxo",
      verifiedAt: "2026-12-18",
      status: "ok",
    };
    const p = mk({ media, attributes, links: [roomLink] });
    expect(publishGate(p, config)).toEqual([]);
    expect(orderedChannels(p)).toEqual([]);
    expect(roomChannels(p).map((l) => l.id)).toEqual(["lnk_luxo"]);
  });
});

describe("medição: precedência antes do estado", () => {
  const m = (method: Measurement["method"], state: Measurement["state"], durationS?: number): Measurement => ({
    target: { place: "largo" },
    mode: "walk",
    method,
    state,
    durationS,
    computedAt: "2026-12-18",
  });
  const largo = { place: "largo" };

  it("'não se aplica' manual bloqueia a rota automática (acesso só por barco)", () => {
    const p = mk({ measurements: [m("route_osm", "yes", 300), m("manual", "not_applicable")] });
    expect(effectiveMeasurement(p, largo, "walk")).toBeUndefined();
    expect(isNotApplicable(p, largo, "walk")).toBe(true);
  });

  it("e por isso não satisfaz filtro de tempo a pé nem entra na ordenação", () => {
    const barco = mk({ slug: "barco", measurements: [m("route_osm", "yes", 300), m("manual", "not_applicable")] });
    const perto = mk({ slug: "perto", measurements: [m("route_osm", "yes", 400)] });
    const out = applyCriteria([barco, perto], { walkTime: { anchor: "largo", maxMin: 10 } }, { walkTime: "largo" });
    expect(out.map((p) => p.slug)).toEqual(["perto"]);
  });

  it("medição manual 'yes' vence um 'não se aplica' de rota", () => {
    const p = mk({ measurements: [m("route_osm", "not_applicable"), m("manual", "yes", 600)] });
    expect(effectiveMeasurement(p, largo, "walk")?.method).toBe("manual");
    expect(isNotApplicable(p, largo, "walk")).toBe(false);
  });

  it("sem manual, a rota vale", () => {
    const p = mk({ measurements: [m("route_osm", "yes", 300)] });
    expect(effectiveMeasurement(p, largo, "walk")?.durationS).toBe(300);
  });

  it("linha reta nunca vira tempo", () => {
    const p = mk({ measurements: [m("straight_line", "yes", 120)] });
    expect(effectiveMeasurement(p, largo, "walk")).toBeUndefined();
  });

  it("duração 0 (hospedagem no próprio ponto) é medida, não 'não medida'", () => {
    const p = mk({ measurements: [m("route_osm", "yes", 0)] });
    expect(formatWalk(effectiveMeasurement(p, largo, "walk"))).toBe("1 min a pé");
    expect(formatDrive({ ...m("route_osm", "yes", 0), mode: "drive" })).toBe("1 min de carro");
    const out = applyCriteria([p], { walkTime: { anchor: "largo", maxMin: 5 } });
    expect(out).toHaveLength(1);
  });

  it("sem duração não vira texto", () => {
    expect(formatWalk(undefined)).toBeUndefined();
    expect(formatDrive(m("route_osm", "yes"))).toBeUndefined();
  });
});

describe("ordem padrão das listas", () => {
  const walk = (durationS: number): Measurement => ({
    target: { place: "largo" },
    mode: "walk",
    method: "route_osm",
    state: "yes",
    durationS,
    computedAt: "2026-12-18",
  });

  it("sem ordem declarada, ordena pelo tempo a pé até a âncora principal, não pelo nome", () => {
    const longe = mk({ slug: "a", name: "Alfa", measurements: [walk(900)] });
    const perto = mk({ slug: "z", name: "Zeta", measurements: [walk(120)] });
    const sem = mk({ slug: "b", name: "Beta" });
    expect(defaultSort(config)).toEqual({ walkTime: "largo" });
    expect(applyCriteria([longe, sem, perto], undefined, defaultSort(config)).map((p) => p.slug)).toEqual(["z", "a", "b"]);
  });

  it("âncora principal: a do primeiro filtro de tempo; senão a primeira âncora; sem nenhuma, por nome", () => {
    expect(mainAnchor({ walkFilters: [], anchors: ["matriz"] })).toBe("matriz");
    expect(defaultSort({ walkFilters: [], anchors: [] })).toBe("name");
  });
});

describe("hospedagem sem link válido (ADR-0020)", () => {
  const link = (status: BookingLink["status"], extra: Partial<BookingLink> = {}): BookingLink => ({
    id: "l",
    channel: "booking",
    url: "https://example.com",
    status,
    verifiedAt: "2026-12-10",
    ...extra,
  });

  it("só é reservável com ao menos um link que pode ser seguido agora", () => {
    expect(isBookable(mk({ links: [link("ok")] }))).toBe(true);
    expect(isBookable(mk({ links: [link("ok", { roomType: "luxo" })] }))).toBe(true);
    expect(isBookable(mk({ links: [link("expired"), link("broken")] }))).toBe(false);
    expect(isBookable(mk({ links: [] }))).toBe(false);
  });
});

describe("domínio da URL por canal (ADR-0028)", () => {
  it("Booking e Airbnb só nos seus domínios, com https", () => {
    expect(channelUrlProblem("booking", "https://www.booking.com/hotel/br/x.html")).toBeNull();
    expect(channelUrlProblem("airbnb", "https://www.airbnb.com.br/rooms/1")).toBeNull();
    expect(channelUrlProblem("booking", "https://booking.com.evil.net/x")).toMatch(/não é domínio/);
    expect(channelUrlProblem("booking", "https://evilbooking.com/x")).toMatch(/não é domínio/);
    expect(channelUrlProblem("airbnb", "http://www.airbnb.com/rooms/1")).toMatch(/https/);
    expect(channelUrlProblem("official_site", "https://pousada.com.br/reservas")).toBeNull();
  });

  it("example.com só vale para dados fictícios, também na saída", () => {
    expect(channelUrlProblem("booking", "https://example.com/demo/booking/x")).toMatch(/não é domínio/);
    expect(channelUrlProblem("booking", "https://example.com/demo/booking/x", { demo: true })).toBeNull();
    const link = { id: "x", channel: "booking" as const, url: "https://example.com/demo/booking/x", verifiedAt: "2026-12-18", status: "ok" as const };
    expect(isOutboundAllowed(link)).toBe(false);
    expect(isOutboundAllowed(link, true)).toBe(true);
  });
});
