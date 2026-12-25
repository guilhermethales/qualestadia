import { describe, expect, it } from "vitest";
import { dataForSeoReader, GoogleStoppedError } from "./dataforseo";

type Handler = (path: string, body: Record<string, unknown>[] | undefined) => unknown;
const reader = (handler: Handler, log: string[] = []) =>
  dataForSeoReader({
    login: "l",
    password: "p",
    baseUrl: "https://api.test",
    sleep: async () => {},
    log: (l) => log.push(l),
    fetch: (async (url: string, init: { body?: string }) => Response.json(handler(url.replace("https://api.test/", ""), init.body ? JSON.parse(init.body) : undefined))) as unknown as typeof fetch,
  });
const LOC = { lat: -21.11, lng: -44.17 };

describe("DataForSEO", () => {
  it("envia, espera a fila e devolve os comentários sem nada de quem escreveu", async () => {
    let polls = 0;
    let posted: Record<string, unknown>[] = [];
    const r = await reader((path, body) => {
      if (body) {
        posted = body;
        return { status_code: 20000, cost: 0.0075, tasks: [{ id: "t1", status_code: 20100, data: { tag: body[0]!.tag } }] };
      }
      expect(path).toBe("reviews/task_get/t1");
      if (++polls < 3) return { status_code: 20000, tasks: [{ id: "t1", status_code: 40602, status_message: "Task In Queue" }] };
      return {
        status_code: 20000,
        tasks: [
          {
            id: "t1",
            status_code: 20000,
            result: [
              {
                rating: { value: 4.7, votes_count: 312 },
                reviews_count: 312,
                items: [
                  { review_id: "a", review_text: "Great", original_review_text: "Ótimo café", timestamp: "2026-10-01 10:00:00 +00:00", rating: { value: 5 }, profile_name: "Fulano", profile_url: "https://x" },
                  { review_id: "b", review_text: null, timestamp: "2026-10-01 10:00:00 +00:00", rating: { value: 4 } },
                ],
              },
            ],
          },
        ],
      };
    }).reviews([{ id: "ref-1", placeId: "ChIJ", location: LOC, depth: 100 }]);
    expect(posted[0]).toMatchObject({ place_id: "ChIJ", depth: 100, sort_by: "newest", priority: 1, language_code: "pt", tag: "ref-1" });
    expect(r.costUsd).toBe(0.0075);
    expect(r.found.get("ref-1")).toEqual({ score: 4.7, reviewCount: 312, ids: ["a", "b"], reviews: [{ id: "a", text: "Ótimo café", stars: 5, date: "2026-10-01" }] });
    expect(JSON.stringify([...r.found])).not.toContain("Fulano");
  });

  it("lugar que não existe volta null; tarefa com erro não aparece", async () => {
    const r = await reader((path, body) => {
      if (body) return { status_code: 20000, tasks: body.map((b, i) => ({ id: `t${i}`, status_code: 20100, data: { tag: b.tag } })) };
      return { status_code: 20000, tasks: [path.endsWith("t0") ? { id: "t0", status_code: 40102, status_message: "No Search Results." } : { id: "t1", status_code: 50000, status_message: "Internal" }] };
    }).places([{ id: "x", keyword: "X", location: LOC }, { id: "y", keyword: "Y", location: LOC }]);
    expect([...r.found]).toEqual([["x", null]]);
  });

  it("sem saldo para a rodada", async () => {
    await expect(reader(() => ({ status_code: 40200, status_message: "Payment Required." })).places([{ id: "x", keyword: "X", location: LOC }])).rejects.toThrow(GoogleStoppedError);
  });
});
