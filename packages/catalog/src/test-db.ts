/**
 * Só para testes: banco efêmero (PGlite) com os catálogos fictícios publicados e a sessão no
 * papel `qe_web`, o mesmo do site. Se o leitor precisar de algo além do que `qe_web` pode ler,
 * os testes quebram.
 */
import { loadDemoCatalog, loadDestinationConfig } from "@qe/content";
import { publishDemoCatalog } from "@qe/db";
import { createTestDb } from "@qe/db/testing";
import { DbCatalogReader } from "./db";

export const DEMO_DESTINATIONS = ["tiradentes", "sao-miguel-dos-milagres"] as const;

export async function createDbReader() {
  const { db, client } = await createTestDb();
  for (const dest of DEMO_DESTINATIONS) await publishDemoCatalog(db, loadDemoCatalog(dest), loadDestinationConfig(dest).name);
  await client.exec("SET ROLE qe_web");
  return { reader: new DbCatalogReader(db, { allowDemo: true }), close: () => client.close() };
}
