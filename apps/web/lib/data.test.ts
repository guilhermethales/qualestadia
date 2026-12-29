import { beforeEach, describe, expect, it, vi } from "vitest";
import { findBundle, getOpenSections, getStaysBundle, guidesWithStays, publishedGuides } from "./data";
import { sitemapEntries } from "./sitemap";

const reader = vi.hoisted(() => ({ destination: vi.fn(), listProperties: vi.fn(async () => []), news: vi.fn(async () => []) }));
const hasCityContent = vi.hoisted(() => vi.fn((dest: string) => dest !== ""));
vi.mock("next/cache", () => ({ cacheLife: () => {}, cacheTag: () => {} }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("404");
  },
}));
vi.mock("@qe/catalog", () => ({ getCatalogReader: () => reader }));
vi.mock("@qe/content", async (original) => ({ ...(await original<typeof import("@qe/content")>()), hasCityContent }));

const milagres = "sao-miguel-dos-milagres";
const published = { config: { landings: [], anchors: [], walkFilters: [], filters: [] }, isDemo: false, regions: [], places: [], attributes: new Map() };

beforeEach(() => {
  hasCityContent.mockReturnValue(true);
  reader.destination.mockImplementation(async (d: string) => (d === "tiradentes" ? published : null));
});

describe("destino sem versão publicada", () => {
  it("com conteúdo, abre sem hospedagens e sem marca de demonstração", async () => {
    expect(await findBundle(milagres)).toMatchObject({ hasStays: false, isDemo: false, config: { name: "São Miguel dos Milagres" } });
    expect((await publishedGuides()).map((g) => g.destination)).toEqual([
      "tiradentes",
      milagres,
      "paraty",
      "gramado",
      "ouro-preto",
      "morro-de-sao-paulo",
      "angra-dos-reis",
      "ilha-grande",
      "ilhabela",
    ]);
    expect((await guidesWithStays()).map((g) => g.destination)).toEqual(["tiradentes"]);
    await expect(getStaysBundle(milagres)).rejects.toThrow("404");
    expect(await getOpenSections(milagres)).toMatchObject({ stays: false, tours: true, arrival: true, season: true, roteiros: true, passeios: true, eventos: true, trilhas: true });
  });

  it("o sitemap leva o conteúdo e nenhuma página de hospedagem", async () => {
    const paths = (await sitemapEntries(milagres, "paginas")).map((e) => e.path);
    expect(paths).toEqual(expect.arrayContaining(["/", "/o-que-fazer", "/como-chegar", "/quando-ir", "/o-que-fazer/roteiros", "/o-que-fazer/roteiros/3-dias", "/o-que-fazer/passeios", "/o-que-fazer/eventos", "/o-que-fazer/trilhas"]));
    expect((await sitemapEntries("angra-dos-reis", "paginas")).map((e) => e.path)).not.toContain("/o-que-fazer/trilhas"); // menos de 3 trilhas
    expect(paths.filter((p) => /^\/(hospedage|selecoes|perto-de|regioes)/.test(p))).toEqual([]);
    expect(await sitemapEntries(milagres, "hospedagens")).toEqual([]);
    expect(await sitemapEntries(milagres, "selecoes")).toEqual([]);
  });

  it("sem conteúdo, fica fora do ar", async () => {
    hasCityContent.mockReturnValue(false);
    expect(await findBundle(milagres)).toBeNull();
    expect((await publishedGuides()).map((g) => g.destination)).toEqual(["tiradentes"]);
  });

  it("publicada a primeira versão, as hospedagens entram", async () => {
    reader.destination.mockResolvedValue(published);
    expect(await getStaysBundle(milagres)).toMatchObject({ hasStays: true });
    expect((await guidesWithStays()).map((g) => g.destination)).toContain(milagres);
  });
});
