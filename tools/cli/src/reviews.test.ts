/** `pnpm qe reviews`: a leitura paga (DataForSEO e IA) é recusada no staging antes de qualquer chamada. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RefreshReviewsInput } from "@qe/reviews";
import { reviewsCommand } from "./reviews";

const CITY = "tiradentes";
const STAGING = "postgres://qe_worker:segredo@proxy.exemplo.test:1111/qe";
const PRODUCTION = "postgres://qe_worker:segredo@proxy.exemplo.test:2222/qe";
const calls = vi.hoisted(() => ({ opened: 0, readers: 0, llms: 0, refresh: [] as unknown[] }));

vi.mock("@qe/db", async (original) => ({
  ...(await original<typeof import("@qe/db")>()),
  createDb: () => {
    calls.opened++;
    return { db: {}, client: { end: async () => {} } };
  },
}));
vi.mock("@qe/llm", async (original) => ({
  ...(await original<typeof import("@qe/llm")>()),
  createLlmClient: () => {
    calls.llms++;
    return {};
  },
}));
vi.mock("@qe/reviews", async (original) => ({
  ...(await original<typeof import("@qe/reviews")>()),
  dataForSeoReader: () => {
    calls.readers++;
    return {};
  },
  refreshReviews: async (_db: unknown, input: unknown) => {
    calls.refresh.push(input);
    return {
      candidates: 0, enrolled: 0, planned: { lookups: 0, checks: 0, fullReads: 0, summaries: 0 }, matched: 0, pending: [], notFound: 0, read: 0,
      summaries: { approved: 0, rejected: 0, insufficient: 0 }, failed: 0, googleUsd: 0, llmUsd: 0, changed: false,
    };
  },
}));

const fetchSpy = vi.fn(async () => {
  throw new Error("nenhuma chamada de rede nos testes");
});

beforeEach(() => {
  Object.assign(calls, { opened: 0, readers: 0, llms: 0, refresh: [] });
  fetchSpy.mockClear();
  vi.stubGlobal("fetch", fetchSpy);
  vi.spyOn(console, "log").mockImplementation(() => {});
  for (const key of Object.keys(process.env)) if (key.startsWith("STAGING_")) vi.stubEnv(key, undefined);
  vi.stubEnv("QE_ENV", undefined);
  vi.stubEnv("DATAFORSEO_LOGIN", "l");
  vi.stubEnv("DATAFORSEO_PASSWORD", "p");
  vi.stubEnv("OPENROUTER_API_KEY", "k");
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function use(env: Record<string, string>) {
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
}

describe("reviews", () => {
  it.each([
    ["QE_ENV=staging", { DATABASE_URL: STAGING, QE_ENV: "staging" }],
    ["sem QE_ENV, como no .env.staging.local", { DATABASE_URL: STAGING, STAGING_WORKER_URL: STAGING }],
    ["túnel local", { DATABASE_URL: "postgres://qe_worker:segredo@localhost:7000/qe", STAGING_WORKER_URL: STAGING }],
    ["QE_ENV=production por engano", { DATABASE_URL: STAGING, STAGING_WORKER_URL: STAGING, QE_ENV: "production" }],
  ])("staging recusado antes de abrir o banco ou chamar as APIs: %s", async (_name, env) => {
    use(env);
    for (const args of [[CITY], [CITY, "--fast"]]) {
      const error = await reviewsCommand(args).then(() => null, (e: Error) => e);
      expect(error?.message).toMatch(/reviews recusado: .*staging.*--dry-run/);
      expect(error?.message).not.toMatch(/segredo|exemplo/);
    }
    expect(calls).toEqual({ opened: 0, readers: 0, llms: 0, refresh: [] });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("staging com --dry-run continua, sem leitor nem IA", async () => {
    use({ DATABASE_URL: STAGING, QE_ENV: "staging" });
    await reviewsCommand([CITY, "--dry-run"]);
    expect(calls).toMatchObject({ opened: 1, readers: 0, llms: 0 });
    const input = calls.refresh[0] as RefreshReviewsInput;
    expect(input.dryRun).toBe(true);
    expect(input).not.toHaveProperty("google");
    expect(input).not.toHaveProperty("llm");
  });

  it.each([
    ["produção", { DATABASE_URL: PRODUCTION, QE_ENV: "production" }],
    ["banco local", { DATABASE_URL: "postgres://qe:qe@localhost:5433/qe" }],
  ])("permitido: %s", async (_name, env) => {
    use(env);
    await reviewsCommand([CITY]);
    expect(calls).toMatchObject({ opened: 1, readers: 1, llms: 1 });
    expect((calls.refresh[0] as RefreshReviewsInput).dryRun).toBe(false);
  });

  it("sem DATABASE_URL, o erro continua o mesmo", async () => {
    vi.stubEnv("DATABASE_URL", undefined);
    await expect(reviewsCommand([CITY])).rejects.toThrow(/exige DATABASE_URL/);
  });
});
