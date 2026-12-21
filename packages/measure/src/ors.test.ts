import { describe, expect, it } from "vitest";
import { NoRouteError, orsRouter, RouterStoppedError } from "./ors";

const route = {
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      geometry: { type: "LineString", coordinates: [[-44.1769, -21.1104, 905.2], [-44.1775, -21.1110, 912.8], [-44.178, -21.1118, 923.1]] },
      properties: { summary: { distance: 651.4, duration: 469 }, ascent: 18.3, descent: 0.4, way_points: [0, 2] },
    },
  ],
  metadata: { engine: { version: "9.3.0", build_date: "2026-11-02", graph_date: "2026-12-07" } },
};

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

/** fetch simulado: devolve as respostas na ordem e guarda as requisições. Relógio e espera falsos. */
function harness(responses: (Response | Error)[]) {
  const requests: { url: string; init: RequestInit }[] = [];
  const sleeps: number[] = [];
  let clock = 1_000_000;
  const router = orsRouter({
    apiKey: "test-key",
    fetch: (async (url: string, init: RequestInit) => {
      requests.push({ url, init });
      const r = responses.shift();
      if (!r) throw new Error("no more responses");
      if (r instanceof Error) throw r;
      return r;
    }) as typeof fetch,
    sleep: async (ms) => {
      sleeps.push(ms);
      clock += ms;
    },
    now: () => clock,
  });
  return { router, requests, sleeps, tick: (ms: number) => (clock += ms) };
}

const A = { lat: -21.1104, lng: -44.1769 };
const B = { lat: -21.1118, lng: -44.178 };

describe("orsRouter", () => {
  it("pede a rota a pé com elevação, com a chave no cabeçalho e coordenadas em [lng, lat]", async () => {
    const h = harness([json(200, route)]);
    const r = await h.router.walk(A, B);
    const req = h.requests[0]!;
    expect(req.url).toBe("https://api.heigit.org/openrouteservice/v2/directions/foot-walking/geojson");
    expect(new Headers(req.init.headers).get("authorization")).toBe("test-key");
    expect(JSON.parse(String(req.init.body))).toEqual({ coordinates: [[A.lng, A.lat], [B.lng, B.lat]], elevation: true, instructions: false });
    expect(r).toMatchObject({ distanceM: 651.4, ascentM: 18.3, descentM: 0.4, engineVersion: "ors 9.3.0 graph 2026-12-07" });
    expect(r.coordinates).toHaveLength(3);
    expect(h.router.calls).toBe(1);
  });

  it("rota de comprimento zero: o ORS omite a distância e ela vale 0", async () => {
    const zero = { ...route, features: [{ ...route.features[0], properties: { summary: {}, ascent: 0, descent: 0 } }] };
    const h = harness([json(200, zero)]);
    expect((await h.router.walk(A, A)).distanceM).toBe(0);
  });

  it("no máximo 40 por minuto: espera o intervalo entre chamadas", async () => {
    const h = harness([json(200, route), json(200, route)]);
    await h.router.walk(A, B);
    h.tick(400);
    await h.router.walk(A, B);
    expect(h.sleeps).toEqual([1100]);
  });

  it("429 por minuto: espera o pedido e tenta de novo", async () => {
    const h = harness([json(429, { error: "Rate Limit Exceeded" }, { "retry-after": "20" }), json(200, route)]);
    expect((await h.router.walk(A, B)).distanceM).toBe(651.4);
    expect(h.sleeps).toContain(20_000);
    expect(h.router.calls).toBe(2);
  });

  it("429 com espera longa é cota diária: para a rodada sem esperar", async () => {
    const relative = harness([json(429, { error: "Quota exceeded" }, { "x-ratelimit-reset": String(6 * 3600) })]);
    await expect(relative.router.walk(A, B)).rejects.toBeInstanceOf(RouterStoppedError);
    expect(relative.sleeps).toEqual([]);
    const epoch = harness([json(429, { error: "Quota exceeded" }, { "x-ratelimit-reset": String(1_767_000_000) })]);
    await expect(epoch.router.walk(A, B)).rejects.toBeInstanceOf(RouterStoppedError);
  });

  it("429 com x-ratelimit-reset curto em segundos restantes: espera e tenta de novo", async () => {
    const h = harness([json(429, { error: "Rate Limit Exceeded" }, { "x-ratelimit-reset": "30" }), json(200, route)]);
    expect((await h.router.walk(A, B)).distanceM).toBe(651.4);
    expect(h.sleeps).toContain(30_000);
  });

  it("chave recusada (401/403) para a rodada", async () => {
    await expect(harness([json(403, { error: "Access to this API has been disallowed" })]).router.walk(A, B)).rejects.toBeInstanceOf(RouterStoppedError);
    await expect(harness([json(401, { error: "Unauthorized" })]).router.walk(A, B)).rejects.toBeInstanceOf(RouterStoppedError);
  });

  it("ponto sem rua por perto ou rota inexistente falha só o par", async () => {
    const msg = { error: { code: 2010, message: "Could not find routable point within a radius of 350.0 meters of specified coordinate 0" } };
    const e = await harness([json(404, msg)]).router.walk(A, B).catch((x) => x);
    expect(e).toBeInstanceOf(NoRouteError);
    expect(e.message).toContain("350.0 meters");
    await expect(harness([json(400, { error: { code: 2009, message: "Route could not be found" } })]).router.walk(A, B)).rejects.toBeInstanceOf(NoRouteError);
  });

  it("resposta parada: cancela no limite de tempo (com timer que segura o processo) e tenta de novo", async () => {
    let calls = 0;
    const router = orsRouter({
      apiKey: "k",
      timeoutMs: 20,
      minIntervalMs: 0,
      sleep: async () => {},
      fetch: (async (_url: string, init: RequestInit) => {
        if (++calls === 1)
          // Nunca responde: só termina quando o sinal cancela.
          return new Promise<Response>((_, reject) => init.signal!.addEventListener("abort", () => reject(init.signal!.reason)));
        return json(200, route);
      }) as typeof fetch,
    });
    expect((await router.walk(A, B)).distanceM).toBe(651.4);
    expect(router.calls).toBe(2);
  });

  it("erro do servidor ou da rede: tenta de novo duas vezes, depois falha o par", async () => {
    const ok = harness([json(502, { error: "Bad Gateway" }), new TypeError("fetch failed"), json(200, route)]);
    expect((await ok.router.walk(A, B)).distanceM).toBe(651.4);
    const down = harness([json(503, {}), json(503, {}), json(503, {})]);
    const e = await down.router.walk(A, B).catch((x) => x);
    expect(e).toBeInstanceOf(Error);
    expect(e).not.toBeInstanceOf(RouterStoppedError);
    expect(e).not.toBeInstanceOf(NoRouteError);
    expect(down.router.calls).toBe(3);
  });
});
