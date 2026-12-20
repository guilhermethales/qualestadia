// O drizzle-kit só reconhece `geometry` como tipo nativo e põe aspas em `geography(Point,4326)`,
// o que o Postgres lê como um tipo inexistente. Roda depois de cada `drizzle-kit generate`.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";

const dir = new URL("../migrations/", import.meta.url);
for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql"))) {
  const path = new URL(file, dir);
  const sql = readFileSync(path, "utf8");
  const fixed = sql.replace(/"(geography\([A-Za-z]+,\d+\))"/g, "$1");
  if (fixed !== sql) {
    writeFileSync(path, fixed);
    console.log(`unquoted geography types in ${file}`);
  }
}
