/**
 * Fatia de Tiradentes (docs/arquitetura.md §6) sobre o catálogo fictício, nos dois leitores:
 * JSON e banco (PGlite, lendo como `qe_web`). A comparação item a item fica em equivalence.test.ts.
 */
import { afterAll, beforeAll, describe, expect, it, afterEach } from "vitest";
import { loadSelection } from "@qe/content";
import { describeRoomAttribute, effectiveMeasurement, formatWalk, isOutboundAllowed, orderedChannels } from "@qe/domain";
import { assertSourceAllowed, JsonCatalogReader, type CatalogReader } from "./index";
import { JsonCatalogDiagnostics } from "./diagnostics";
import { createDbReader } from "./test-db";

const json = new JsonCatalogReader();
let db: Awaited<ReturnType<typeof createDbReader>>;
beforeAll(async () => {
  db = await createDbReader();
}, 60_000);
afterAll(() => db.close());

const readers: [string, () => CatalogReader][] = [
  ["json", () => json],
  ["db", () => db.reader],
];

describe.each(readers)("fatia Tiradentes (%s)", (_, get) => {
  let reader: CatalogReader;
  beforeAll(() => {
    reader = get();
  });

  it("seleção 'hidro a até 15 min do Largo das Forras' traz 4 pousadas, ordenadas por tempo", async () => {
    const sel = loadSelection("tiradentes", "hidro-a-15-min-do-largo-das-forras")!;
    const list = await reader.listProperties("tiradentes", { criteria: sel.criteria, sort: sel.sort });
    expect(list.map((p) => p.slug)).toEqual([
      "pousada-sobrado-das-forras",
      "pousada-casarao-ouro-velho",
      "pousada-recanto-santo-antonio",
      "pousada-varanda-do-rio",
    ]);
  });

  it("hidro só numa categoria: o texto afirma 'só' quando todas as outras são conhecidas", async () => {
    const p = await reader.getProperty("tiradentes", "pousada-sobrado-das-forras");
    expect(describeRoomAttribute(p!, "banheira_hidromassagem", "Banheira de hidromassagem")).toBe(
      "Banheira de hidromassagem só no quarto Luxo",
    );
  });

  it("estado desconhecido não satisfaz o filtro (Beco do Ouro fica fora)", async () => {
    const sel = loadSelection("tiradentes", "hidro-a-15-min-do-largo-das-forras")!;
    const list = await reader.listProperties("tiradentes", { criteria: sel.criteria });
    expect(list.some((p) => p.slug === "pousada-beco-do-ouro")).toBe(false);
  });

  it("rascunho reprovado no portão não aparece e não tem página", async () => {
    const all = await reader.listProperties("tiradentes");
    expect(all.some((p) => p.slug === "pousada-ladeira-do-sol")).toBe(false);
    expect(await reader.getProperty("tiradentes", "pousada-ladeira-do-sol")).toBeNull();
  });

  it("o leitor do site não expõe rascunhos; só o de diagnóstico vê", async () => {
    expect("allProperties" in reader).toBe(false);
    const diag = await new JsonCatalogDiagnostics().allProperties("tiradentes");
    expect(diag.some((p) => p.slug === "pousada-ladeira-do-sol" && p.status === "draft")).toBe(true);
  });

  it("tempo exibido vem da rota, com ladeira", async () => {
    const p = await reader.getProperty("tiradentes", "pousada-recanto-santo-antonio");
    const m = effectiveMeasurement(p!, { place: "largo-das-forras" }, "walk");
    expect(m?.method).not.toBe("straight_line");
    expect(formatWalk(m)).toMatch(/^9 min a pé · 700 m · ladeira forte$/);
  });

  it("link de saída é encontrado pelo id e conhece a hospedagem", async () => {
    const p = await reader.getProperty("tiradentes", "pousada-sobrado-das-forras");
    const link = p!.links[0]!;
    const found = await reader.findLink("tiradentes", link.id);
    expect(found?.property.slug).toBe("pousada-sobrado-das-forras");
  });

  it("link de um destino não é encontrado pelo guia de outro destino", async () => {
    const p = await reader.getProperty("tiradentes", "pousada-sobrado-das-forras");
    expect(await reader.findLink("sao-miguel-dos-milagres", p!.links[0]!.id)).toBeNull();
  });
});

describe.each(readers)("canais de saída no catálogo demo, ADR-0028 (%s)", (_, get) => {
  let reader: CatalogReader;
  beforeAll(() => {
    reader = get();
  });

  it("toda hospedagem publicada tem Booking ou Airbnb, e só eles viram botão", async () => {
    for (const dest of ["tiradentes", "sao-miguel-dos-milagres"]) {
      for (const p of await reader.listProperties(dest)) {
        const shown = orderedChannels(p).map((l) => l.channel);
        expect(shown.length, p.slug).toBeGreaterThan(0);
        expect(shown.every((c) => c === "booking" || c === "airbnb"), p.slug).toBe(true);
      }
    }
  });

  it("link de site oficial existe no dado, mas /ir/ não o aceita", async () => {
    const p = await reader.getProperty("tiradentes", "pousada-sobrado-das-forras");
    const site = p!.links.find((l) => l.channel === "official_site")!;
    expect((await reader.findLink("tiradentes", site.id))?.link.id).toBe(site.id);
    expect(isOutboundAllowed(site)).toBe(false);
  });
});

describe("JsonCatalogReader: cidade só com conteúdo", () => {
  it("destino sem JSON fictício: sem bundle, listas e fichas vazias, como no banco", async () => {
    expect(await json.destination("paraty")).toBeNull();
    expect(await json.listProperties("paraty")).toEqual([]);
    expect(await json.getProperty("paraty", "qualquer")).toBeNull();
    expect(await json.findLink("paraty", "qualquer")).toBeNull();
  });
});

describe("trava de produção", () => {
  const keys = ["QE_ENV", "VERCEL_ENV"] as const;
  const prev = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  afterEach(() => {
    for (const k of keys) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
  });
  it("produção recusa o catálogo JSON", () => {
    process.env.QE_ENV = "production";
    expect(() => assertSourceAllowed("json")).toThrow();
  });
  it("deploy de produção da Vercel recusa o JSON mesmo sem QE_ENV", () => {
    delete process.env.QE_ENV;
    process.env.VERCEL_ENV = "production";
    expect(() => assertSourceAllowed("json")).toThrow();
  });
});
