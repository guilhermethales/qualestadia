import { resolveQeEnv, type QeEnv } from "@qe/sites";

/** QE_ENV: production | staging | development. Previews da Vercel usam staging. Ver resolveQeEnv. */
export function qeEnv(): QeEnv {
  return resolveQeEnv();
}

export const isIndexableEnv = () => qeEnv() === "production";
