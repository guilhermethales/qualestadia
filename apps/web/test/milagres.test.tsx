import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { defaultSort, filterStateToCriteria, nearestBeach, parseFilterParams } from "@qe/domain";
import MethodPage from "@/app/[site]/como-medimos/page";
import FilteredPage from "@/app/[site]/filtrar/page";
import PropertyPage from "@/app/[site]/hospedagem/[slug]/page";
import StaysPage, { generateMetadata as staysMetadata } from "@/app/[site]/hospedagens/page";
import HomePage from "@/app/[site]/page";
import RegionPage, { generateMetadata as regionMetadata } from "@/app/[site]/regioes/[regiao]/page";
import { beachText } from "@/lib/beach";
import { findBundle, listCityStays, listProperties } from "@/lib/data";
import { quickFilters } from "@/lib/filters";
import { cardData } from "@/lib/listing";
import { sitemapEntries } from "@/lib/sitemap";
import { renderHtml, visibleText } from "./render-page";

/**
 * Guia "praia primeiro" (ADR-0047) com as hospedagens fictícias de Milagres. O dono decidiu: o texto é
 * "Praia mais próxima: Patacho", nunca "na Praia do Patacho", que promete pé na areia.
 */
vi.mock("next/cache", () => ({ cacheLife: () => {}, cacheTag: () => {} }));
vi.mock("next/root-params", () => ({ site: async () => "sao-miguel-dos-milagres" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {} }), usePathname: () => "/", notFound: () => { throw new Error("404"); } }));

const DEST = "sao-miguel-dos-milagres";
const params = <T extends object>(x: T) => Promise.resolve({ site: DEST, ...x });
const text = async (page: React.ReactNode) => visibleText(await renderHtml(page));
const ficha = async (slug: string) => text(await PropertyPage({ params: params({ slug }), searchParams: Promise.resolve({}) }));
const praia = async (regiao: string) => text(await RegionPage({ params: params({ regiao }), searchParams: Promise.resolve({}) } as never));
const filtrar = async (f: string) => text(await FilteredPage({ params: params({}), searchParams: Promise.resolve({ f }) }));

const BEACHES = "Patacho|Lage|Tatuamunha|Porto da Rua|Toque|São Miguel|Riacho|Marceneiro|Barra de Camaragibe|Camaragibe";
/** O que nenhuma página de hospedagem pode dizer. */
const LOCATION_CLAIMS: [string, RegExp][] = [
  ["hospedagem na praia", new RegExp(`(?:pousadas?|casas?|chalés?|hot[eé](?:l|is)|hospedagens?|hospedagem|fica|ficam|localizad[ao]s?|situad[ao]s?)(?: [^\\s.,:;]+){0,3} n[ao]s? (?:praia|beira|areia|${BEACHES})`, "i")],
  ["pé na areia", /p[ée] na areia|beira-mar|frente (?:para o|ao) mar/i],
  ["tipo · na praia", new RegExp(`· (?:n[ao] )?(?:praia d[aeo] )?(?:${BEACHES})(?: \\(vila\\))?$`, "im")],
  ["longe da praia", /longe da praia/i],
];
const EMPTY_WALK: [string, RegExp][] = [
  ["bloco Caminhada", /^caminhada$/im],
  ["minutos a pé", /\bmin(?:utos)? a pé/i],
  ["tempo a pé vazio", /a pé(?::| até| de)? *(?:—|-|a confirmar|não medid[ao]|sem medida|$)/im],
  ["não medida", /não medid[ao]/i],
  ["vazio no meio do texto", /\bundefined\b|\bnull\b|\bNaN\b/],
];
/** O aviso da ficha nega a promessa: é a única frase que pode citá-la. */
const DISCLAIMER = "Mais próxima não quer dizer pé na areia nem acesso direto.";
const problems = (page: string, rules: [string, RegExp][]) => page.replaceAll(DISCLAIMER, "").split("\n").flatMap((l) => rules.filter(([, re]) => re.test(l)).map(([name]) => `${name}: ${l}`));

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
    for (const p of await listProperties(DEST)) expect(problems(await ficha(p.slug), rules), p.slug).toEqual([]);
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

  // A home e "Como medimos" também falam de passeios: lá, "a pé" entre praias é fato com fonte.
  it("home e como medimos", async () => {
    const home = await text(await HomePage());
    const method = await text(await MethodPage());
    for (const page of [home, method]) expect(problems(page, [LOCATION_CLAIMS[2]!, LOCATION_CLAIMS[3]!, EMPTY_WALK[0]!, EMPTY_WALK[3]!, EMPTY_WALK[4]!])).toEqual([]);
    expect(home).toContain("Em qual praia ficar em São Miguel dos Milagres?");
    expect(home).toMatch(/Para quem é: quem quer enseada/);
    expect(home).toContain("4 hospedagens");
    expect(method).toContain("Como sabemos a praia");
  });
});

describe("praia mais próxima", () => {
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
  });

  it("distância de meio em meio quilômetro, só acima de 1.500 m", async () => {
    const { beach } = (await findBundle(DEST))!;
    const toque = beach!.line.find((p) => p.region === "praia-do-toque")!;
    const at = (km: number) => beachText({ region: "praia-do-toque", lat: toque.lat + (km * 0.6) / 111.195, lng: toque.lng - (km * 0.8) / 109.75 }, beach);
    expect(at(1.4)).toBe("Praia mais próxima: Toque");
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
