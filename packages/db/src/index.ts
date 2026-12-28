import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

export * as schema from "./schema";
export { parsePointEwkb, toMultiPolygonEwkt, toPointEwkt, type LatLng } from "./schema/columns";

export {
  publish,
  writePublication,
  checkPublication,
  lockDestination,
  destinationTag,
  ensureDestination,
  PublicationError,
  KEEP_PUBLICATIONS,
  type AnyDatabase,
  type PublicationInput,
  type PublishOptions,
  type ClosedPropertyEntry,
  type RedirectEntry,
} from "./publish";
export { publishDemoCatalog } from "./demo";
export { assignRegions, RESOLVER_REVISION, resolveProperty } from "./resolve";
export { inWaves } from "./concurrent";
export { lockPropertyMedia, tryLockPropertyMedia } from "./locks";

export type Database = ReturnType<typeof createDb>["db"];

/**
 * Conexão com o Postgres. Cada serviço passa a URL do seu usuário (`qe_web`, `qe_worker`, `qe_readonly`).
 *
 * `prepare`: o web passa pelo PgBouncer em modo transação (ADR-0005) e fica sem prepared statements
 * (padrão). O worker e a CLI (`import`, `curation:sync`) conectam direto no Postgres e ligam
 * `prepare: true`. Sem prepared statement, o postgres.js descreve cada consulta com parâmetros numa
 * ida e volta separada e não manda as consultas concorrentes em sequência pela conexão
 * (pipelining). Com o banco a 200 ms (CLI na máquina de quem opera, Action no GitHub), um lote de
 * 250 registros levava 10 minutos.
 *
 * `connectTimeout` (segundos, padrão 5): o web pede mais, porque o build gera ~1200 páginas com
 * 4 workers numa máquina de 2 núcleos, e uma conexão que demora a abrir derruba o build inteiro.
 */
export function createDb(url: string, opts: { max?: number; prepare?: boolean; connectTimeout?: number } = {}) {
  const raw = postgres(url, {
    prepare: opts.prepare ?? false,
    max: opts.max ?? 5,
    connect_timeout: opts.connectTimeout ?? 5,
    idle_timeout: 20,
  });
  const client = opts.prepare ? alwaysPrepare(raw) : raw;
  return { db: drizzle(client, { schema }), client };
}

/**
 * O Drizzle chama `unsafe(..., { prepare: false })` em toda consulta que não recebeu nome, e isso
 * vence a opção global. Aqui o `unsafe` do cliente e o das transações (`begin`, `savepoint`) passam
 * a preparar sempre. O nome do statement é o do postgres.js (um por formato de consulta, por conexão).
 */
function alwaysPrepare<T extends postgres.Sql>(sql: T): T {
  type Fn = (...args: unknown[]) => unknown;
  const s = sql as unknown as Record<string, Fn>;
  const unsafe = s.unsafe!;
  s.unsafe = (query, args, options) => unsafe(query, args, { ...(options as object | undefined), prepare: true });
  for (const scope of ["begin", "savepoint"] as const) {
    const original = s[scope];
    if (!original) continue;
    s[scope] = (...args) => {
      const fn = args.pop() as (tx: postgres.Sql) => unknown;
      return original(...args, (tx: postgres.Sql) => fn(alwaysPrepare(tx)));
    };
  }
  return sql;
}
