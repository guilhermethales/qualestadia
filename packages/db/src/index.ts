import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

export * as schema from "./schema";
export { parsePointEwkb, toPointEwkt, type LatLng } from "./schema/columns";

export { publish, ensureDestination, PublicationError, KEEP_PUBLICATIONS, type AnyDatabase, type PublicationInput, type PublishOptions } from "./publish";
export { publishDemoCatalog } from "./demo";
export { resolveProperty } from "./resolve";

export type Database = ReturnType<typeof createDb>["db"];

/**
 * Conexão com o Postgres. Atrás do PgBouncer em modo transação (ADR-0005), sem prepared
 * statements. Cada serviço passa a URL do seu usuário (`qe_web`, `qe_worker`, `qe_readonly`).
 */
export function createDb(url: string, opts: { max?: number } = {}) {
  const client = postgres(url, { prepare: false, max: opts.max ?? 5, connect_timeout: 5, idle_timeout: 20 });
  return { db: drizzle(client, { schema }), client };
}
