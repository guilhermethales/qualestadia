import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { comparePublishedRegions, defaultSort, filterStateToCriteria, nearestBeach, parseFilterParams } from "@qe/domain";
import { loadDemoCatalog, loadDestinationGeography } from "@qe/content";
import MethodPage from "@/app/[site]/como-medimos/page";
import FilteredPage from "@/app/[site]/filtrar/page";
import PropertyPage, { generateMetadata as propertyMetadata } from "@/app/[site]/hospedagem/[slug]/page";
import StaysPage, { generateMetadata as staysMetadata } from "@/app/[site]/hospedagens/page";
import HomePage, { generateMetadata as homeMetadata } from "@/app/[site]/page";
import RegionPage, { generateMetadata as regionMetadata } from "@/app/[site]/regioes/[regiao]/page";
import { beachText } from "@/lib/beach";
import { findBundle, listCityStays, listProperties } from "@/lib/data";
import { quickFilters } from "@/lib/filters";
import { cardData } from "@/lib/listing";
import { sitemapEntries } from "@/lib/sitemap";
import { EMPTY_WALK, LOCATION_CLAIMS, problems } from "./beach-rules";
import { renderHtml, visibleText } from "./render-page";

/**
 * Guia "praia primeiro" (ADR-0047) com as hospedagens fictícias de Milagres. O dono decidiu: o texto é
 * "Praia mais próxima: Patacho", nunca "na Praia do Patacho", que promete pé na areia.
 */
vi.mock("next/cache", () => ({ cacheLife: () => {}, cacheTag: () => {} }));
vi.mock("next/root-params", () => ({ site: async () => "sao-miguel-dos-milagres" }));
// O mapa só desenha no navegador: aqui interessa o que a página entrega a ele.
const maps = vi.hoisted(() => [] as Record<string, unknown>[]);
vi.mock("@/components/property-map", () => ({ PropertyMap: (props: Record<string, unknown>) => { maps.push(props); return null; } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {} }), usePathname: () => "/", notFound: () => { throw new Error("404"); } }));

const DEST = "sao-miguel-dos-milagres";
const params = <T extends object>(x: T) => Promise.resolve({ site: DEST, ...x });
const text = async (page: React.ReactNode) => visibleText(await renderHtml(page));
const ficha = async (slug: string) => text(await PropertyPage({ params: params({ slug }), searchParams: Promise.resolve({}) }));
const praia = async (regiao: string) => text(await RegionPage({ params: params({ regiao }), searchParams: Promise.resolve({}) } as never));
const filtrar = async (f: string) => text(await FilteredPage({ params: params({}), searchParams: Promise.resolve({ f }) }));

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-20T12:00:00Z") });
});
afterAll(() => {
  vi.useRealTimers();
});

describe("as regras de texto pegam o que devem", () => {
  it.each(["Pousada na Praia do Patacho", "Pousada pequena na praia", "Fica na Praia do Toque", "Pousadas e casas no Patacho", "Pousada · Praia do Patacho", "Pousada pé na areia", "Longe da praia"])("%s", (s) => {
    expect(problems(s, LOCATION_CLAIMS)).not.toEqual([]);
  });
  it.each(["Caminhada", "5 min a pé", "A pé: —", "a pé", "a pé até a confirmar", "Caminhada não medida"])("%s", (s) => {
    expect(problems(s, EMPTY_WALK)).not.toEqual([]);
  });
  it.each(["Praia mais próxima: Patacho, a cerca de 2 km", "Pousadas e casas perto da Praia do Patacho", "Perto da vila de Porto de Pedras", "Fica na ponta norte, longe do Marceneiro."])("aceita: %s", (s) => {
    expect(problems(s, [...LOCATION_CLAIMS, ...EMPTY_WALK])).toEqual([]);
  });
});

describe("nenhuma página diz que a hospedagem fica na praia nem mostra 'a pé' vazio", () => {
  const rules = [...LOCATION_CLAIMS, ...EMPTY_WALK];

  it("fichas", async () => {
    for (const p of await listProperties(DEST)) {
      const { title, description } = await propertyMetadata({ params: params({ slug: p.slug }), searchParams: Promise.resolve({}) });
      expect(description).toBeTruthy();
      expect(problems(`${await ficha(p.slug)}\n${JSON.stringify(title)}\n${description}`, rules), p.slug).toEqual([]);
    }
  });

  it("lista, lista com filtro e páginas das praias, com o título e a descrição", async () => {
    const b = (await findBundle(DEST))!;
    const stays = await text(await StaysPage());
    expect(problems(`${stays}\n${JSON.stringify(await staysMetadata())}`, rules)).toEqual([]);
    expect(problems(await filtrar("patacho,toque"), rules)).toEqual([]);
    for (const r of b.regions) {
      const meta = JSON.stringify(await regionMetadata({ params: params({ regiao: r.slug }) } as never));
      expect(problems(`${await praia(r.slug)}\n${meta}`, rules), r.slug).toEqual([]);
    }
  });

  // A home e "Como medimos" também falam de passeios: lá, "a pé" entre praias é fato com fonte, e o tempo não é cobrado.
  it("home e como medimos", async () => {
    const home = await text(await HomePage());
    const method = await text(await MethodPage());
    const meta = await homeMetadata();
    const walkRules = EMPTY_WALK.filter(([name]) => name !== "minutos a pé" && name !== "tempo a pé vazio");
    for (const page of [`${home}\n${meta.description}`, method]) expect(problems(page, [...LOCATION_CLAIMS, ...walkRules])).toEqual([]);
    expect(home).toContain("Em qual praia ficar em São Miguel dos Milagres?");
    expect(home).toMatch(/Para quem é: quem quer enseada/);
    expect(home).toContain("4 hospedagens");
    expect(method).toContain("Como sabemos a praia");
  });
});

describe("ordem da costa", () => {
  const COAST = ["porto-de-pedras", "praia-do-patacho", "praia-de-tatuamunha", "praia-de-porto-da-rua", "praia-do-toque", "praia-de-sao-miguel", "praia-do-marceneiro", "barra-de-camaragibe"];
  const hrefs = (page: string) => [...page.matchAll(/^\[\/regioes\/([a-z-]+)\]/gm)].map((m) => m[1]!);

  it("os dados chegam na ordem da publicação, por tipo e nome, que não é a da costa", () => {
    const { regions } = loadDemoCatalog(DEST);
    expect(regions).toEqual([...regions].sort(comparePublishedRegions));
    expect(regions.map((r) => r.slug).filter((r) => COAST.includes(r))).not.toEqual(COAST);
  });

  it("a home mostra as praias de norte a sul, nos atalhos e nos cartões", async () => {
    const home = await text(await HomePage());
    expect(home).toContain("De norte a sul.");
    const [shortcuts, cards] = home.split("Em qual praia ficar em São Miguel dos Milagres?");
    expect(hrefs(shortcuts!)).toEqual(COAST);
    expect(hrefs(cards!)).toEqual(COAST);
  });

  it("e também o guia sem hospedagens e a lista de regiões", async () => {
    expect((await findBundle(DEST))!.regions.map((r) => r.slug)).toEqual(loadDestinationGeography(DEST)!.regions.map((r) => r.slug));
  });
});

describe("praia mais próxima", () => {
  it("os lugares fictícios têm a coordenada do geografia.yaml", () => {
    const real = new Map(loadDestinationGeography(DEST)!.places.map((p) => [p.slug, [p.lat, p.lng]]));
    for (const p of loadDemoCatalog(DEST).places) expect([p.lat, p.lng], p.slug).toEqual(real.get(p.slug));
  });

  it("a região de cada hospedagem fictícia é a que a conta do @qe/domain dá", async () => {
    const { beach } = (await findBundle(DEST))!;
    for (const p of await listProperties(DEST)) expect(nearestBeach(p, beach!.line)?.beach.region, p.slug).toBe(p.region);
  });

  it("cartão: exata, só no Airbnb, longe da linha das praias e vila", async () => {
    const b = (await findBundle(DEST))!;
    const all = await listProperties(DEST);
    const line = (slug: string) => {
      const c = cardData(all.find((p) => p.slug === slug)!, { regions: b.regions, config: b.config, beach: b.beach });
      return `${c.beach}|${c.approx ? "aprox" : "exata"}`;
    };
    expect(line("pousada-exemplo")).toBe("Praia mais próxima: Patacho|exata");
    expect(line("casa-vento-leste")).toBe("Praia mais próxima: Patacho|aprox");
    expect(line("chales-do-sitio-velho")).toMatch(/^Praia mais próxima: Patacho, a cerca de \d(,5)? km\|exata$/);
    expect(line("pousada-da-balsa")).toBe("Perto da vila de Porto de Pedras|exata");
    expect(line("sitio-dos-cajueiros")).toMatch(/^Vila mais próxima: Porto de Pedras, a cerca de \d(,5)? km\|exata$/);
  });

  it("o cartão na lista diz quando a localização é aproximada, e só nesse caso", async () => {
    const cards = (await filtrar("patacho")).split(/^\[\/hospedagem\//m).slice(1);
    const card = (slug: string) => cards.filter((c) => c.startsWith(`${slug}]`)).join("\n");
    expect(card("casa-vento-leste")).toMatch(/Praia mais próxima: Patacho\n\(O anúncio não mostra o endereço exato\.\)\n· localização aproximada/);
    expect(card("pousada-exemplo")).toContain("Praia mais próxima: Patacho");
    expect(card("pousada-exemplo")).not.toContain("aproximada");
  });

  it("vila: perto até 1.500 m; longe, a mais próxima com a distância, na ficha, na busca e na trilha", async () => {
    const at = (km: number) => ({ region: "porto-de-pedras", lat: -9.1610263 + (km * 0.6) / 111.195, lng: -35.2969865 - (km * 0.8) / 109.78 });
    const { beach } = (await findBundle(DEST))!;
    expect(beachText(at(1.4), beach)).toBe("Perto da vila de Porto de Pedras");
    expect(beachText(at(1.6), beach)).toBe("Vila mais próxima: Porto de Pedras, a cerca de 1,5 km");
    expect(beachText(at(22.1), beach)).toBe("Vila mais próxima: Porto de Pedras, a cerca de 22 km");
    const page = async (slug: string) => {
      const p = await PropertyPage({ params: params({ slug }), searchParams: Promise.resolve({}) });
      const { description } = await propertyMetadata({ params: params({ slug }), searchParams: Promise.resolve({}) });
      return `${await renderHtml(p)}\n${description}`;
    };
    const far = await page("sitio-dos-cajueiros");
    expect(far).toMatch(/Vila mais próxima: Porto de Pedras, a cerca de \d/);
    expect(far).toContain('"name":"Vila mais próxima: Porto de Pedras"');
    expect(far).not.toContain("Perto da vila");
    const near = await page("pousada-da-balsa");
    expect(near).toContain('"name":"Perto da vila de Porto de Pedras"');
  });

  it("descrição de busca sem resumo: a frase da praia ou da vila", async () => {
    const description = async (slug: string) => (await propertyMetadata({ params: params({ slug }), searchParams: Promise.resolve({}) })).description;
    expect(await description("casa-vento-leste")).toBe("Casa inteira na região de São Miguel dos Milagres. Praia mais próxima: Patacho. Estrutura, quartos e onde reservar.");
    expect(await description("casa-da-ladeira")).toContain("Perto da vila de Porto de Pedras.");
  });

  it("o ponto de uma localização aproximada não sai da ficha: nem no mapa, nem no HTML", async () => {
    const all = await listProperties(DEST);
    const delivered = async (slug: string) => {
      maps.length = 0;
      const html = await renderHtml(await PropertyPage({ params: params({ slug }), searchParams: Promise.resolve({}) }));
      expect(maps, slug).toHaveLength(1);
      return { map: maps[0]!, all: html + JSON.stringify(maps) };
    };
    const approx = all.filter((p) => p.locationPrecision === "approx");
    expect(approx.length).toBeGreaterThan(2);
    for (const p of approx) {
      const d = await delivered(p.slug);
      expect(d.map, p.slug).not.toHaveProperty("highlight");
      expect(d.map.area, p.slug).toBeTruthy();
      expect(d.all.includes(String(p.lat)) || d.all.includes(String(p.lng)), p.slug).toBe(false);
    }
    const exact = all.find((p) => p.slug === "pousada-exemplo")!;
    expect((await delivered(exact.slug)).map.highlight).toMatchObject({ lat: exact.lat, lng: exact.lng });
  });


  it("distância de meio em meio quilômetro, só acima de 1.500 m", async () => {
    const { beach } = (await findBundle(DEST))!;
    const toque = beach!.line.find((p) => p.region === "praia-do-toque")!;
    const at = (km: number) => beachText({ region: "praia-do-toque", lat: toque.lat + (km * 0.6) / 111.195, lng: toque.lng - (km * 0.8) / 109.75 }, beach);
    expect(at(1.45)).toBe("Praia mais próxima: Toque");
    expect(at(1.6)).toBe("Praia mais próxima: Toque, a cerca de 1,5 km");
    expect(at(2.05)).toBe("Praia mais próxima: Toque, a cerca de 2 km");
    expect(at(2.6)).toBe("Praia mais próxima: Toque, a cerca de 2,5 km");
  });

  it("ficha: para quem é a praia, localização aproximada e estacionamento a confirmar", async () => {
    const exact = await ficha("pousada-jangada-azul");
    expect(exact).toContain("Praia mais próxima: Patacho");
    expect(exact).toContain("Para quem quer enseada, coqueiros e acesso organizado.");
    expect(exact).toContain("Fica na ponta norte, longe do Marceneiro.");
    expect(exact).toMatch(/Estacionamento\s+A confirmar/i);
    expect(exact).not.toMatch(/localização aproximada/i);
    expect(await ficha("casa-vento-leste")).toMatch(/localização aproximada/i);
  });
});

describe("filtro e ordem", () => {
  it("uma praia; duas praias somam (ou); praia e piscina cruzam (e)", async () => {
    const b = (await findBundle(DEST))!;
    const slugs = async (f: string) => (await listCityStays(DEST, filterStateToCriteria(b.config, parseFilterParams(b.config, { f })))).map((p) => p.region);
    expect(new Set(await slugs("patacho"))).toEqual(new Set(["praia-do-patacho"]));
    const [patacho, toque, both] = await Promise.all([slugs("patacho"), slugs("toque"), slugs("patacho,toque")]);
    expect(both).toHaveLength(patacho.length + toque.length);
    expect(await slugs("patacho,piscina")).toHaveLength(3);
  });

  it("filtros rápidos trazem as praias com a contagem", async () => {
    const b = (await findBundle(DEST))!;
    const all = await listCityStays(DEST);
    const count = (f: string, label: string) => quickFilters(all, b.config, parseFilterParams(b.config, { f })).find((c) => c.label === label)?.count;
    expect(count("", "Patacho")).toBe(4);
    expect(count("toque", "Patacho")).toBe(4); // a da própria praia, mesmo com outra ligada
    expect(count("toque,piscina", "Patacho")).toBe(3);
    expect(count("toque", "Lage")).toBeUndefined(); // sem hospedagem, some
  });

  it("ficha mais completa primeiro", async () => {
    const b = (await findBundle(DEST))!;
    const order = (await listCityStays(DEST, undefined, defaultSort(b.config, b.regions))).map((p) => p.slug);
    expect(order.indexOf("pousada-exemplo")).toBeLessThan(order.indexOf("chale-beira-rio"));
  });
});

it("praia com menos de três hospedagens fica fora do sitemap", async () => {
  const paths = (await Promise.all((["paginas", "hospedagens", "selecoes"] as const).map((k) => sitemapEntries(DEST, k)))).flat().map((e) => e.path);
  expect(paths).toContain("/regioes/praia-do-patacho");
  expect(paths).not.toContain("/regioes/praia-da-lage");
});
