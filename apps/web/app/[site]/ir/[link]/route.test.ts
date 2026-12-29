/** `/ir/`: o clique vai ao banco e ao PostHog com o mesmo id, sem atrasar o redirecionamento. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ record: vi.fn(), capture: vi.fn(), init: vi.fn(), pending: [] as Promise<unknown>[] }));
const link = { id: "link-1", channel: "booking", url: "https://www.booking.com/hotel/br/x.html", verifiedAt: "2026-12-28", status: "ok" };
const property = { id: "prop-1", slug: "pousada-x", isDemo: false };

vi.mock("@qe/catalog", () => ({
  getCatalogReader: () => ({ findLink: async () => ({ link, property, destination: "tiradentes" }) }),
  getClickRecorder: () => ({ record: m.record }),
}));
vi.mock("next/server", () => ({ after: (fn: () => Promise<unknown>) => void m.pending.push(fn()) }));
vi.mock("posthog-node", () => ({
  PostHog: class {
    constructor(...args: unknown[]) {
      m.init(...args);
    }
    capture = m.capture;
    shutdown = async () => {};
  },
}));

const { GET } = await import("./route");
const SESSION = "0193f0a0-1111-7abc-8def-0123456789ab";

async function click(query = "", ua = "Mozilla/5.0") {
  const req = new Request(`https://ondeficaremtiradentes.com.br/ir/link-1${query}`, { headers: { "user-agent": ua } });
  const res = await GET(req, { params: Promise.resolve({ site: "tiradentes", link: "link-1" }) });
  await Promise.all(m.pending.splice(0));
  return res;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "phc_teste");
  vi.stubEnv("NEXT_PUBLIC_POSTHOG_HOST", "https://proxy.exemplo.com.br");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("/ir/ → PostHog", () => {
  it("mesmo id do banco, ligado ao visitante e à sessão, sem perfil de pessoa e sem passar pelo proxy", async () => {
    const res = await click(`?p=property&pos=1&d=visitante&s=${SESSION}`);
    expect(res.status).toBe(302);
    expect(m.init).toHaveBeenCalledWith("phc_teste", expect.objectContaining({ host: "https://us.i.posthog.com" }));
    const event = m.capture.mock.calls[0]![0];
    expect(event).toMatchObject({
      event: "outbound_click",
      distinctId: "visitante",
      properties: { site: "tiradentes", page_type: "property", property_id: "prop-1", $process_person_profile: false, $session_id: SESSION },
    });
    expect(event.uuid).toBe(m.record.mock.calls[0]![0].clickId);
    expect(event.timestamp.toISOString()).toBe(event.properties.ts);
  });

  it("sessão inválida: o evento vai sem ela", async () => {
    await click("?p=property&d=visitante&s=lixo");
    expect(m.capture.mock.calls[0]![0].properties).not.toHaveProperty("$session_id");
  });

  it("sem o id do visitante, redireciona e grava só no banco (ADR-0043)", async () => {
    const res = await click("?p=property&pos=1");
    expect(res.status).toBe(302);
    expect(m.capture).not.toHaveBeenCalled();
    expect(m.record).toHaveBeenCalledWith(expect.objectContaining({ distinctId: null, isBot: false }));
  });

  it("robô vai só ao banco", async () => {
    await click("?d=visitante", "Googlebot/2.1");
    expect(m.capture).not.toHaveBeenCalled();
    expect(m.record).toHaveBeenCalledWith(expect.objectContaining({ isBot: true }));
  });

  it("sem chave (staging), nada é enviado", async () => {
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "");
    expect((await click("?d=visitante")).status).toBe(302);
    expect(m.init).not.toHaveBeenCalled();
  });
});
