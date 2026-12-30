/**
 * Onde a leitura paga do Google Maps (DataForSEO e IA) pode rodar: na produção e no banco local. No
 * staging, não (ADR-0025): a produção pagaria de novo pelos mesmos dados.
 *
 * O banco não diz de que ambiente é, e o `.env.staging.local` não traz `QE_ENV`. Por isso a regra é
 * fechada: banco fora desta máquina só com `QE_ENV=production`, como nos comandos da produção no
 * AGENTS.md. Se os endereços `STAGING_*_URL` estiverem no ambiente, o banco deles é recusado até com
 * `QE_ENV=production`.
 */
const LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

function parse(url: string | undefined): URL | null {
  try {
    return new URL(url ?? "");
  } catch {
    return null;
  }
}

/** Motivo para recusar a leitura paga com este ambiente, ou `null` se ela pode rodar. Nunca cita o endereço do banco. */
export function paidReadingBlock(env: NodeJS.ProcessEnv = process.env): string | null {
  const db = parse(env.DATABASE_URL);
  const isStagingDb = !!db?.host && Object.entries(env).some(([key, value]) => /^STAGING_\w*URL$/.test(key) && parse(value)?.host === db.host);
  if (isStagingDb) return "o banco é o do staging";
  if (env.QE_ENV === "staging") return "QE_ENV=staging";
  if (env.QE_ENV === "production" || (db && LOCAL_HOSTS.includes(db.hostname))) return null;
  return "o banco não é local e falta QE_ENV=production: pode ser o do staging";
}
