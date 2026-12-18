import type { QeEnv } from "@qe/sites";

/** QE_ENV: production | staging | development. Previews da Vercel usam staging. */
export function qeEnv(): QeEnv {
  const e = process.env.QE_ENV;
  return e === "production" || e === "staging" ? e : "development";
}

export const isIndexableEnv = () => qeEnv() === "production";
