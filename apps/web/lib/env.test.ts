import { describe, expect, it } from "vitest";
import { resolveQeEnv } from "@qe/sites";

describe("resolveQeEnv: configuração ambígua não cai em development", () => {
  it("local sem QE_ENV é development", () => {
    expect(resolveQeEnv({})).toBe("development");
  });

  it("valor inválido é erro", () => {
    expect(() => resolveQeEnv({ QE_ENV: "prod" })).toThrow(/inválido/);
  });

  it("deploy da Vercel sem QE_ENV é erro", () => {
    expect(() => resolveQeEnv({ VERCEL: "1", VERCEL_ENV: "preview" })).toThrow(/obrigatório/);
  });

  it("deploy de produção da Vercel segue o QE_ENV: staging enquanto não há produção (ADR-0025)", () => {
    expect(resolveQeEnv({ VERCEL: "1", VERCEL_ENV: "production", QE_ENV: "staging" })).toBe("staging");
    expect(resolveQeEnv({ VERCEL: "1", VERCEL_ENV: "production", QE_ENV: "production" })).toBe("production");
  });

  it("preview da Vercel com staging é aceito", () => {
    expect(resolveQeEnv({ VERCEL: "1", VERCEL_ENV: "preview", QE_ENV: "staging" })).toBe("staging");
  });
});
