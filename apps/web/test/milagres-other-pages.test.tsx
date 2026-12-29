import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Property } from "@qe/domain";
import { GET } from "@/app/[site]/encerrada/[slug]/route";
import RankingPage from "@/app/[site]/ranking/page";
import { listProperties } from "@/lib/data";
import { LOCATION_CLAIMS, problems } from "./beach-rules";
import { renderHtml, visibleText } from "./render-page";

/** Ranking e hospedagem encerrada de Milagres: os dados fictícios não têm nota do guia nem encerrada, então entram aqui. */
const DEST = "sao-miguel-dos-milagres";
vi.mock("next/cache", () => ({ cacheLife: () => {}, cacheTag: () => {} }));
vi.mock("next/root-params", () => ({ site: async () => "sao-miguel-dos-milagres" }));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("404"); } }));
vi.mock("@/lib/data", async (original) => {
  const data = await original<typeof import("@/lib/data")>();
  const scored = async (dest: string) => (await data.listProperties(dest)).map((p, i): Property => ({ ...p, guideScore: { score: 9 - i / 10, group: "pousadas", position: i + 1, ranked: 16 } as unknown as Property["guideScore"] }));
  return {
    ...data,
    getStaysBundle: async (dest: string) => {
      const b = await data.getStaysBundle(dest);
      return { ...b, config: { ...b.config, guideScore: (await data.getStaysBundle("tiradentes")).config.guideScore } };
    },
    getRanking: async (dest: string) => [{ group: "hospedagens", properties: await scored(dest) }],
    getClosedProperty: async (dest: string) => ({ name: "Pousada Encerrada", closedAt: "2026-12-10", nearby: await data.listProperties(dest) }),
  };
});

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-20T12:00:00Z") });
});
afterAll(() => {
  vi.useRealTimers();
});

describe("a praia mais próxima, nunca a região, ao lado do tipo", () => {
  const expected = ["Pousada · Praia mais próxima: Patacho", "Pousada · Perto da vila de Porto de Pedras", "Chalé · Vila mais próxima: Porto de Pedras, a cerca de"];
  const check = async (page: string) => {
    for (const e of expected) expect(page).toContain(e);
    expect(page.match(/ · (?:Praia mais próxima|Perto da vila|Vila mais próxima)/g)).toHaveLength((await listProperties(DEST)).length);
    expect(problems(page, LOCATION_CLAIMS)).toEqual([]);
  };

  it("ranking", async () => {
    await check(visibleText(await renderHtml(await RankingPage())));
  });

  it("encerrada", async () => {
    const res = await GET(new Request("http://x/"), { params: Promise.resolve({ site: DEST, slug: "pousada-encerrada" }) });
    expect(res.status).toBe(410);
    await check(visibleText(await res.text()));
  });
});
