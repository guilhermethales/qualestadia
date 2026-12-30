import { describe, expect, it } from "vitest";
import { paidReadingBlock } from "./environment";

const STAGING = "postgres://qe_worker:segredo@proxy.exemplo.test:1111/qe";
const PRODUCTION = "postgres://qe_worker:segredo@proxy.exemplo.test:2222/qe";
const LOCAL = "postgres://qe:segredo@localhost:5433/qe";

describe("onde a leitura paga do Google Maps pode rodar", () => {
  it.each([
    ["QE_ENV=staging", { DATABASE_URL: STAGING, QE_ENV: "staging" }],
    ["QE_ENV=staging, por túnel local", { DATABASE_URL: "postgres://w@localhost:7000/qe", QE_ENV: "staging" }],
    ["staging sem QE_ENV, com o .env.staging.local carregado", { DATABASE_URL: STAGING, STAGING_WORKER_URL: STAGING }],
    ["staging sem QE_ENV, com o endereço colado", { DATABASE_URL: STAGING }],
    ["staging com QE_ENV=development", { DATABASE_URL: STAGING, QE_ENV: "development" }],
    ["staging com QE_ENV=production por engano", { DATABASE_URL: STAGING, QE_ENV: "production", STAGING_WORKER_URL: STAGING }],
    ["staging com outro usuário do mesmo banco", { DATABASE_URL: STAGING, QE_ENV: "production", STAGING_READONLY_URL: STAGING.replace("qe_worker", "qe_readonly") }],
    ["túnel local, com o .env.staging.local carregado", { DATABASE_URL: LOCAL, STAGING_WORKER_URL: STAGING }],
    ["túnel local com QE_ENV=production, com o .env.staging.local carregado", { DATABASE_URL: LOCAL, QE_ENV: "production", STAGING_WORKER_URL: STAGING }],
    ["endereço que não é URL", { DATABASE_URL: "qe_worker:segredo@banco" }],
  ])("recusa: %s", (_name, env) => {
    const block = paidReadingBlock(env as unknown as NodeJS.ProcessEnv);
    expect(block).toMatch(/staging/);
    expect(block).not.toMatch(/segredo|exemplo/);
  });

  it.each([
    ["produção", { DATABASE_URL: PRODUCTION, QE_ENV: "production" }],
    ["produção, com o .env.staging.local também carregado", { DATABASE_URL: PRODUCTION, QE_ENV: "production", STAGING_WORKER_URL: STAGING }],
    ["worker da produção, na rede interna do Railway", { DATABASE_URL: "postgres://w:s@postgres.railway.internal:5432/qe", QE_ENV: "production" }],
    ["banco local sem QE_ENV", { DATABASE_URL: "postgres://qe:qe@localhost:5433/qe" }],
    ["banco local com QE_ENV=development", { DATABASE_URL: "postgres://qe:qe@127.0.0.1:5433/qe", QE_ENV: "development" }],
    ["banco local com QE_ENV=development, com o .env.staging.local carregado", { DATABASE_URL: LOCAL, QE_ENV: "development", STAGING_WORKER_URL: STAGING }],
    ["banco local, com STAGING_WORKER_URL vazia", { DATABASE_URL: LOCAL, STAGING_WORKER_URL: "" }],
    ["banco local em IPv6", { DATABASE_URL: "postgres://qe:qe@[::1]:5433/qe" }],
  ])("permite: %s", (_name, env) => {
    expect(paidReadingBlock(env as unknown as NodeJS.ProcessEnv)).toBeNull();
  });
});
