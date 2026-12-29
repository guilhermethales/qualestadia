import { describe, expect, it } from "vitest";
import {
  applyCriteria,
  catalogAsOf,
  completenessScore,
  filterChoices,
  isAttributeFilter,
  knownTokens,
  tokenToCriterion,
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
  isPriceSampleCurrent,
  isRatingShown,
  isListingAmenitiesShown,
  isListingRulesShown,
  nightlyPrice,
  pickPriceStays,
  priceLevels,
  priceRanges,
  priceSampleValidUntil,
  priceStayCandidates,
  stayKind,
  lodgingType,
  stayToday,
  type BookingLink,
  type ListingAmenities,
  type ListingRules,
  type ListingRating,
  type PriceSample,
  type Measurement,
  type DestinationConfig,
  type Property,
  type RoomType,
  type AttributeMap,
  cityStays,
  neighborMunicipality,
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
    {
      key: "property_kind",
      slug: "tipo",
      label: "Tipo",
      group: "tipo",
      scope: "property",
      kind: "property_kind",
      options: [
        { value: "pousada", label: "Pousada", slug: "pousada" },
        { value: "casa", label: "Casa inteira", slug: "casa-inteira" },
        { value: "quarto_privativo", label: "Quarto privativo", slug: "quarto-privativo" },
      ],
    },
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
  prices: { occupancies: [{ adults: 2, children: 0 }] },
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

describe("validade de notas e amostras de preço (ADR-0017, ADR-0027)", () => {
  const asOf = new Date("2026-12-18T12:00:00Z");
  const link: BookingLink = { id: "lnk_b", channel: "airbnb", url: "https://example.com/b", verifiedAt: "2026-12-17", status: "ok" };
  const rating = (extra: Partial<ListingRating> = {}): ListingRating => ({
    linkId: "lnk_b",
    channel: "airbnb",
    score: 4.8,
    scale: 5,
    reviewCount: 30,
    observedAt: "2026-12-17",
    ...extra,
  });
  const sample = (extra: Partial<PriceSample> = {}): PriceSample => ({
    linkId: "lnk_b",
    channel: "airbnb",
    checkin: "2027-01-15",
    checkout: "2027-01-17",
    adults: 2,
    total: 98_000,
    taxesIncluded: "unknown",
    collectedAt: "2026-12-18T09:00:00.000Z",
    validUntil: "2027-01-01T09:00:00.000Z",
    ...extra,
  });

  it("nota: pelo menos 5 avaliações e leitura do anúncio há até 14 dias", () => {
    expect(isRatingShown(rating(), asOf)).toBe(true);
    expect(isRatingShown(rating({ reviewCount: 4 }), asOf)).toBe(false);
    expect(isRatingShown(rating({ observedAt: "2026-12-04" }), asOf)).toBe(true);
    expect(isRatingShown(rating({ observedAt: "2026-12-03" }), asOf)).toBe(false);
  });

  it("amostra vale 14 dias depois da coleta e nunca depois do check-in (meia-noite de Brasília)", () => {
    expect(priceSampleValidUntil(new Date("2026-12-18T09:00:00Z"), "2027-01-15").toISOString()).toBe("2027-01-01T09:00:00.000Z");
    expect(priceSampleValidUntil(new Date("2026-12-18T09:00:00Z"), "2026-12-25").toISOString()).toBe("2026-12-25T03:00:00.000Z");
    expect(isPriceSampleCurrent(sample(), asOf)).toBe(true);
    expect(isPriceSampleCurrent(sample(), new Date("2027-01-01T09:00:00Z"))).toBe(false);
  });

  it("nota e amostra saem com o link vencido ou com a própria validade vencida", () => {
    const p = mk({ links: [link], ratings: [rating()], priceSamples: [sample()] });
    expect(withCurrentListingData(p, asOf)).toBe(p);

    const linkExpired = withCurrentListingData(mk({ ...p, links: [{ ...link, verifiedAt: "2026-11-01" }] }), asOf);
    expect(linkExpired.links[0]!.status).toBe("expired");
    expect(linkExpired.ratings).toBeUndefined();
    expect(linkExpired.priceSamples).toBeUndefined();

    const later = withCurrentListingData({ ...p, links: [{ ...link, verifiedAt: "2026-12-30" }], ratings: [rating({ observedAt: "2026-12-30" })] }, new Date("2027-01-02T12:00:00Z"));
    expect(later.priceSamples).toBeUndefined();
    expect(later.ratings).toHaveLength(1);
  });

  it("lista de comodidades do anúncio: sai com o link vencido, com a leitura vencida ou sem itens", () => {
    const list = (extra: Partial<ListingAmenities> = {}): ListingAmenities => ({
      linkId: "lnk_b",
      channel: "airbnb",
      groups: [{ name: "Banheiro", items: ["Secador de cabelo"] }],
      observedAt: "2026-12-17",
      ...extra,
    });
    expect(isListingAmenitiesShown(list(), asOf)).toBe(true);
    expect(isListingAmenitiesShown(list({ observedAt: "2026-12-03" }), asOf)).toBe(false);
    expect(isListingAmenitiesShown(list({ groups: [{ items: [] }] }), asOf)).toBe(false);
    const p = mk({ links: [link], listingAmenities: [list()] });
    expect(withCurrentListingData(p, asOf)).toBe(p);
    expect(withCurrentListingData(mk({ ...p, links: [{ ...link, verifiedAt: "2026-11-01" }] }), asOf).listingAmenities).toBeUndefined();
    expect(withCurrentListingData(mk({ ...p, listingAmenities: [list({ observedAt: "2026-12-01" })] }), asOf).listingAmenities).toBeUndefined();
  });

  it("regras da casa do anúncio: mesmas validades da lista de comodidades; sem regra nenhuma não aparece", () => {
    const rules = (extra: Partial<ListingRules> = {}): ListingRules => ({
      linkId: "lnk_b",
      channel: "airbnb",
      checkIn: { from: "14:00", until: "18:00" },
      pets: { policy: "not_allowed" },
      observedAt: "2026-12-17",
      ...extra,
    });
    expect(isListingRulesShown(rules(), asOf)).toBe(true);
    expect(isListingRulesShown(rules({ observedAt: "2026-12-03" }), asOf)).toBe(false);
    expect(isListingRulesShown({ linkId: "lnk_b", channel: "airbnb", observedAt: "2026-12-17" }, asOf)).toBe(false);
    const p = mk({ links: [link], listingRules: [rules()] });
    expect(withCurrentListingData(p, asOf)).toBe(p);
    expect(withCurrentListingData(mk({ ...p, links: [{ ...link, verifiedAt: "2026-11-01" }] }), asOf).listingRules).toBeUndefined();
    expect(withCurrentListingData(mk({ ...p, listingRules: [rules({ observedAt: "2026-12-01" })] }), asOf).listingRules).toBeUndefined();
  });
});

describe("preço: faixa por noite a partir de estadias coletadas (ADR-0027)", () => {
  const link: BookingLink = { id: "lnk_a", channel: "airbnb", url: "https://example.com/a", verifiedAt: "2026-12-17", status: "ok" };
  // 08/01/2027 é sexta; 10/01, domingo; 12/01, terça; 14/01, quinta.
  const s = (checkin: string, checkout: string, total: number, extra: Partial<PriceSample> = {}): PriceSample => ({
    linkId: "lnk_a",
    channel: "airbnb",
    checkin,
    checkout,
    adults: 2,
    total,
    taxesIncluded: "unknown",
    collectedAt: "2026-12-18T09:00:00.000Z",
    validUntil: "2027-01-01T09:00:00.000Z",
    ...extra,
  });

  it("fim de semana é sexta a domingo; dia de semana, check-in de domingo a quarta; o resto não conta", () => {
    expect(stayKind("2027-01-08", "2027-01-10")).toBe("weekend");
    expect(stayKind("2027-01-10", "2027-01-12")).toBe("weekday");
    expect(stayKind("2027-01-13", "2027-01-15")).toBe("weekday");
    expect(stayKind("2027-01-14", "2027-01-16")).toBeUndefined();
    expect(stayKind("2027-01-09", "2027-01-11")).toBeUndefined();
    expect(stayKind("2027-01-08", "2027-01-11")).toBeUndefined();
  });

  it("preço por noite: total ÷ noites, em reais", () => {
    expect(nightlyPrice(s("2027-01-08", "2027-01-10", 103_400))).toBe(517);
    expect(nightlyPrice(s("2027-01-08", "2027-01-10", 70_632))).toBe(353);
  });

  it("faixa: menor e maior por noite com 3 amostras ou mais; por estadia vale a coleta mais nova", () => {
    const samples = [
      s("2027-01-08", "2027-01-10", 100_000),
      s("2027-01-15", "2027-01-17", 120_000),
      s("2027-01-22", "2027-01-24", 96_000),
      // Coletada de novo depois, mais cara: substitui a de 22/01.
      s("2027-01-22", "2027-01-24", 110_000, { collectedAt: "2026-12-19T09:00:00.000Z" }),
      s("2027-01-10", "2027-01-12", 60_000),
      s("2027-01-12", "2027-01-14", 64_000),
      // Quinta a sábado: fora.
      s("2027-01-14", "2027-01-16", 200_000),
    ];
    const [r, ...rest] = priceRanges({ links: [link], priceSamples: samples });
    expect(rest).toEqual([]);
    expect(r).toMatchObject({
      linkId: "lnk_a",
      adults: 2,
      children: 0,
      weekend: { min: 500, max: 600, samples: 3 },
      samples: 3,
      stays: { from: "2027-01-08", to: "2027-01-24" },
      collected: { from: "2026-12-18T09:00:00.000Z", to: "2026-12-19T09:00:00.000Z" },
      taxesIncluded: "unknown",
    });
    // Só 2 amostras de dia de semana: a linha não aparece.
    expect(r!.weekday).toBeUndefined();
    expect(priceRanges({ links: [link], priceSamples: samples.slice(0, 2) })).toEqual([]);
  });

  it("nível de preço: quartis da mediana de fim de semana, por fonte, com 20 anúncios ou mais", () => {
    const props = Array.from({ length: 20 }, (_, i) => {
      const id = `lnk_${i}`;
      return {
        links: [{ ...link, id }],
        priceSamples: ["2027-01-08", "2027-01-15", "2027-01-22"].map((d) =>
          s(d, `2027-01-${String(Number(d.slice(8)) + 2).padStart(2, "0")}`, (300 + i * 10) * 200, { linkId: id }),
        ),
      };
    });
    const levels = priceLevels(props, { adults: 2, children: 0 });
    expect(levels).toHaveLength(20);
    const of = (i: number) => levels.find((l) => l.linkId === `lnk_${i}`)!.level;
    expect([of(0), of(5), of(6), of(10), of(11), of(14), of(15), of(19)]).toEqual([1, 1, 2, 2, 3, 3, 4, 4]);
    // 19 anúncios: sem nível. Outra ocupação: sem amostras, sem nível.
    expect(priceLevels(props.slice(1), { adults: 2, children: 0 })).toEqual([]);
    expect(priceLevels(props, { adults: 4, children: 0 })).toEqual([]);

    // Região vizinha: os quartis são só da régua, e quem está fora dela é comparado com eles.
    const outside = [0, 1, 2].map((i) => ({ links: [{ ...link, id: `out_${i}` }], priceSamples: props[19]!.priceSamples.map((x) => ({ ...x, linkId: `out_${i}` })) }));
    const mixed = priceLevels([...props, ...outside], { adults: 2, children: 0 }, props);
    expect(mixed.filter((l) => !l.linkId.startsWith("out_"))).toEqual(levels);
    expect(mixed.filter((l) => l.linkId.startsWith("out_")).map((l) => l.level)).toEqual([4, 4, 4]);
    // A régua precisa de 20 anúncios: os de fora não completam a conta.
    expect(priceLevels([...props.slice(1), ...outside], { adults: 2, children: 0 }, props.slice(1))).toEqual([]);
  });

  it("nível sai quando a faixa de fim de semana do anúncio deixa de existir", () => {
    const p = mk({
      links: [link],
      priceSamples: [s("2027-01-08", "2027-01-10", 100_000), s("2027-01-15", "2027-01-17", 100_000), s("2027-01-22", "2027-01-24", 100_000, { validUntil: "2026-12-20T00:00:00.000Z" })],
      priceLevels: [{ linkId: "lnk_a", level: 2, adults: 2, children: 0 }],
    });
    const after = withCurrentListingData(p, new Date("2026-12-21T12:00:00Z"));
    expect(after.priceSamples).toHaveLength(2);
    expect(after.priceLevels).toBeUndefined();
  });

  it("rodízio: próximos 60 dias, as datas com menos amostras primeiro, a mais próxima desempata", () => {
    expect(stayToday(new Date("2026-12-22T02:00:00Z"))).toBe("2026-12-21");
    const candidates = priceStayCandidates("2026-12-22");
    // 22/12/2026 é terça: a primeira estadia (a partir de depois de amanhã) é a de sexta, 25/12.
    expect(candidates[0]).toEqual({ checkin: "2026-12-25", checkout: "2026-12-27", kind: "weekend" });
    expect(candidates.find((c) => c.kind === "weekday")).toEqual({ checkin: "2026-12-27", checkout: "2026-12-29", kind: "weekday" });
    expect(candidates.at(-1)!.checkout <= "2027-02-20").toBe(true);
    expect(candidates.every((c) => c.kind === stayKind(c.checkin, c.checkout))).toBe(true);
    const first = pickPriceStays(candidates, new Map());
    expect(first.map((c) => c.checkin)).toEqual(["2026-12-25", "2026-12-27", "2026-12-28"]);
    const counts = new Map(first.map((c) => [`${c.checkin}/${c.checkout}`, 1]));
    expect(pickPriceStays(candidates, counts).map((c) => c.checkin)).toEqual(["2026-12-29", "2026-12-30", "2027-01-01"]);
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
    // Casa com anúncio próprio também não é botão principal; vem antes dos quartos, na ordem do número.
    const houses = ["Casa 10", "Casa 2"].map((unit) => ({ ...roomLink, id: unit, roomType: undefined, unit }));
    const withHouses = { ...p, links: [...p.links, ...houses] };
    expect(orderedChannels(withHouses)).toEqual([]);
    expect(roomChannels(withHouses).map((l) => l.id)).toEqual(["Casa 2", "Casa 10", "lnk_luxo"]);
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
    expect(defaultSort(config)).toEqual({ guide: "largo" });
    expect(applyCriteria([longe, sem, perto], undefined, defaultSort(config)).map((p) => p.slug)).toEqual(["z", "a", "b"]);
  });

  it("âncora principal: a do primeiro filtro de tempo; senão a primeira âncora; sem nenhuma, a ficha mais completa", () => {
    expect(mainAnchor({ walkFilters: [], anchors: ["matriz"] })).toBe("matriz");
    expect(defaultSort({ walkFilters: [], anchors: [] })).toBe("complete");
    expect(defaultSort(config, [{ slug: "centro" }, { slug: "bairro" }])).toEqual({ guide: "largo", regions: ["centro", "bairro"] });
  });

  const approx = (p: Partial<Property>) => mk({ locationPrecision: "approx", ...p });
  const photo = { src: "https://x/1.jpg", alt: "", width: 1, height: 1, license: "demo" } as Property["media"][number];

  it("sem medição: da região de mediana mais curta para a mais longe, depois as medidas", () => {
    const sort = defaultSort(config, [{ slug: "longe" }, { slug: "centro" }, { slug: "vazia" }]);
    const medidas = [
      mk({ slug: "m1", name: "M1", region: "centro", measurements: [walk(300)] }),
      mk({ slug: "m2", name: "M2", region: "longe", measurements: [walk(1500)] }),
    ];
    const semLonge = approx({ slug: "s-longe", name: "A longe", region: "longe" });
    const semCentro = approx({ slug: "s-centro", name: "Z centro", region: "centro" });
    const semVazia = approx({ slug: "s-vazia", name: "B vazia", region: "vazia" });
    const semOutra = approx({ slug: "s-outra", name: "A outra", region: "outra" });
    const out = applyCriteria([semOutra, semVazia, semLonge, semCentro, ...medidas], undefined, sort).map((p) => p.slug);
    // Medidas primeiro; depois centro (mediana 5 min), longe (25 min), vazia (sem medidas, mas publicada), outra.
    expect(out).toEqual(["m1", "m2", "s-centro", "s-longe", "s-vazia", "s-outra"]);
  });

  it("dentro da região, a ficha mais completa primeiro; empate pelo nome", () => {
    const completa = approx({
      slug: "completa",
      name: "Zeta",
      media: [photo, photo, photo],
      listingAmenities: [{ linkId: "l", channel: "airbnb_coleta", groups: [{ items: ["Wi-Fi"] }], observedAt: "2026-12-18" }] as unknown as Property["listingAmenities"],
      attributes: { piscina: { state: "yes" }, lareira: { state: "no" }, hidro: { state: "unknown" } },
    });
    const pouca = approx({ slug: "pouca", name: "Alfa", media: [photo] });
    const vazia1 = approx({ slug: "vazia-b", name: "Beta" });
    const vazia2 = approx({ slug: "vazia-a", name: "Alfa B" });
    expect(completenessScore(completa)).toBe(3 + 3 + 2);
    const out = applyCriteria([vazia1, pouca, vazia2, completa], undefined, defaultSort(config)).map((p) => p.slug);
    expect(out).toEqual(["completa", "pouca", "vazia-a", "vazia-b"]);
  });

  it("a ordem das regiões vem da lista inteira, não da filtrada", () => {
    const sort = defaultSort(config);
    const all = [
      mk({ slug: "m-a", region: "a", kind: "casa", measurements: [walk(300)] }),
      mk({ slug: "m-b", region: "b", kind: "casa", measurements: [walk(1200)] }),
      approx({ slug: "s-b", name: "A", region: "b", kind: "pousada" }),
      approx({ slug: "s-a", name: "B", region: "a", kind: "pousada" }),
    ];
    const pousadas = applyCriteria(all, tokenToCriterion(config, "pousada"), sort).map((p) => p.slug);
    expect(pousadas).toEqual(["s-a", "s-b"]);
  });

  it("nota e preço não mudam a ordem padrão (ADR-0017, ADR-0027)", () => {
    const a = approx({ slug: "a", name: "A" });
    const b = approx({ slug: "b", name: "B", ratings: [{ score: 10 }] as unknown as Property["ratings"] });
    expect(applyCriteria([b, a], undefined, defaultSort(config)).map((p) => p.slug)).toEqual(["a", "b"]);
  });
});

describe("filtro por tipo de hospedagem", () => {
  it("vira critério de tipo; tipos combinam com OU e com os outros filtros com E", () => {
    expect(tokenToCriterion(config, "casa-inteira")).toEqual({ lodgingType: "casa" });
    const state = parseFilterParams(config, { f: "pousada,casa-inteira,hidro,xyz" });
    expect(state.tokens).toEqual(["casa-inteira", "hidro", "pousada"]);
    const c = filterStateToCriteria(config, state)!;
    const hidro = { id: "r", name: "Q", attributes: { banheira_hidromassagem: { state: "yes" as const } } } as unknown as RoomType;
    expect(evaluate(mk({ kind: "casa", rooms: [hidro] }), c)).toBe(true);
    expect(evaluate(mk({ kind: "pousada", rooms: [hidro] }), c)).toBe(true);
    expect(evaluate(mk({ kind: "hotel", rooms: [hidro] }), c)).toBe(false);
    expect(evaluate(mk({ kind: "casa" }), c)).toBe(false);
  });

  it("não é filtro de atributo; as opções são os tipos", () => {
    const tipo = config.filters[0]!;
    expect(isAttributeFilter(tipo)).toBe(false);
    expect(filterChoices(tipo).map((o) => o.slug)).toEqual(["pousada", "casa-inteira", "quarto-privativo"]);
    expect(knownTokens(config)).toContain("casa-inteira");
  });

  it("casa ou chalé só com anúncio de quarto é quarto privativo, não casa inteira", () => {
    const whole = { id: "l1", channel: "airbnb", url: "https://www.airbnb.com.br/rooms/1", status: "ok" } as BookingLink;
    const room = { ...whole, id: "l2", roomType: "airbnb-1" } as BookingLink;
    const roomOnly = mk({ kind: "casa", links: [room] });
    const mixed = mk({ kind: "casa", links: [room, whole] });
    expect(lodgingType(roomOnly)).toBe("quarto_privativo");
    expect(lodgingType(mk({ kind: "chale", links: [room] }))).toBe("quarto_privativo");
    expect(lodgingType(mixed)).toBe("casa");
    expect(lodgingType(mk({ kind: "pousada", links: [room] }))).toBe("pousada");
    const casa = tokenToCriterion(config, "casa-inteira")!;
    const quarto = tokenToCriterion(config, "quarto-privativo")!;
    expect([evaluate(roomOnly, casa), evaluate(roomOnly, quarto)]).toEqual([false, true]);
    expect([evaluate(mixed, casa), evaluate(mixed, quarto)]).toEqual([true, false]);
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

describe("região de município vizinho (ADR-0003)", () => {
  const cfg = { municipalities: [{ uf: "MG", name: "Cidade" }, { uf: "MG", name: "Vizinho", region: "vila" }] };
  const stays = [{ region: "centro" }, { region: "vila" }];

  it("fica fora das listas da cidade, menos quando o critério cita a região", () => {
    expect(cityStays(stays, cfg)).toEqual([{ region: "centro" }]);
    expect(cityStays(stays, cfg, { region: "centro" })).toEqual([{ region: "centro" }]);
    expect(cityStays(stays, cfg, { any: [{ region: "vila" }, { region: "centro" }] })).toEqual(stays);
    expect(cityStays(stays, { municipalities: [cfg.municipalities[0]!] })).toEqual(stays);
  });

  it("neighborMunicipality devolve o dono da região", () => {
    expect(neighborMunicipality(cfg, "vila")?.name).toBe("Vizinho");
    expect(neighborMunicipality(cfg, "centro")).toBeUndefined();
    expect(neighborMunicipality(cfg, undefined)).toBeUndefined();
  });
});
