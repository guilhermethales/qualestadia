import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { postgis } from "@electric-sql/pglite-postgis";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "./schema";

export const migrationsFolder = fileURLToPath(new URL("../migrations", import.meta.url));
const provisionSql = fileURLToPath(new URL("../scripts/provision.sql", import.meta.url));

/**
 * Banco efêmero em memória (Postgres + PostGIS via PGlite), com todas as migrações aplicadas.
 * Para testes: não precisa de Docker nem de serviço na CI.
 *
 * Repete o caminho de produção: o provisionamento roda como superusuário e as migrações como
 * `qe_migrate`, sem privilégio de superusuário. Uma migração que só funcione como superusuário
 * quebra aqui. Ao final, a sessão volta ao superusuário (os testes trocam de papel com SET ROLE).
 */
export async function createTestDb() {
  const client = new PGlite({ extensions: { postgis } });
  await client.exec(readFileSync(provisionSql, "utf8"));
  await client.exec("SET ROLE qe_migrate");
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder });
  await client.exec("RESET ROLE");
  return { db, client };
}
