import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/schema/index.ts",
  out: "./migrations",
  // A extensão PostGIS cria tabelas e views próprias; o diff ignora o que não é nosso.
  schemaFilter: ["public", "pub", "raw"],
  tablesFilter: ["!spatial_ref_sys", "!geography_columns", "!geometry_columns"],
  dbCredentials: { url: process.env.DATABASE_URL ?? "postgres://qe:qe@localhost:5433/qe" },
  strict: true,
});
