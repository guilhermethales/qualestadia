import { describe, expect, it } from "vitest";
import {
  applyCriteria,
  describeRoomAttribute,
  evaluate,
  filterStateToCriteria,
  parseFilterParams,
  publishGate,
  slopeClass,
  type DestinationConfig,
  type Property,
  type RoomType,
  type AttributeMap,
} from "./index";

const base: Property = {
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

  it("faixas de inclinação", () => {
    expect(slopeClass(3, config.slope)).toBe("flat");
    expect(slopeClass(8, config.slope)).toBe("gentle");
    expect(slopeClass(14, config.slope)).toBe("steep");
  });
});
