import path from "node:path";
import { repoRoot } from "@qe/content";

/**
 * Configuração do worker, lida do ambiente na subida. Falta de variável obrigatória derruba a subida
 * com a lista do que falta (melhor do que um job falhando horas depois).
 *
 * - `DATABASE_URL`: Postgres com o usuário `qe_worker`, conexão direta (sem PgBouncer).
 * - `REDIS_URL`: Redis do BullMQ (`redis://` ou `rediss://`), com AOF e `noeviction` (ADR-0007).
 * - `R2_MEDIA_PUBLIC_URL`: endereço público das fotos, exigido pela publicação quando há fotos.
 * - `REVALIDATE_URL` e `REVALIDATE_SECRET`: revalidação do site; sem elas, fica pendente no banco
 *   e o teto de 24 h do ISR leva a versão ao ar.
 * - `QE_SOURCE_CACHE_ROOT`: pasta do cache das fontes (padrão `.cache/sources` na raiz do repo).
 * - `QE_PUBLISH_DELAY_MS`: janela que junta as mudanças numa publicação (padrão 15 min).
 */
export interface WorkerConfig {
  databaseUrl: string;
  redisUrl: string;
  mediaBaseUrl?: string;
  revalidate?: { endpoint: string; secret: string };
  sourceCacheRoot: string;
  publishDelayMs: number;
}

export const DEFAULT_PUBLISH_DELAY_MS = 15 * 60_000;

export function loadWorkerConfig(env: NodeJS.ProcessEnv = process.env): WorkerConfig {
  const missing = ["DATABASE_URL", "REDIS_URL"].filter((k) => !env[k]);
  if (missing.length) throw new Error(`worker: faltam variáveis de ambiente: ${missing.join(", ")}`);
  const redisUrl = env.REDIS_URL!;
  if (!/^rediss?:\/\//.test(redisUrl)) throw new Error("worker: REDIS_URL deve começar com redis:// ou rediss://");
  if (!!env.REVALIDATE_URL !== !!env.REVALIDATE_SECRET) throw new Error("worker: REVALIDATE_URL e REVALIDATE_SECRET vão juntas");
  const delay = env.QE_PUBLISH_DELAY_MS ? Number(env.QE_PUBLISH_DELAY_MS) : DEFAULT_PUBLISH_DELAY_MS;
  if (!Number.isFinite(delay) || delay < 0) throw new Error("worker: QE_PUBLISH_DELAY_MS deve ser um número de milissegundos ≥ 0");
  return {
    databaseUrl: env.DATABASE_URL!,
    redisUrl,
    mediaBaseUrl: env.R2_MEDIA_PUBLIC_URL || undefined,
    revalidate: env.REVALIDATE_URL ? { endpoint: env.REVALIDATE_URL, secret: env.REVALIDATE_SECRET! } : undefined,
    sourceCacheRoot: env.QE_SOURCE_CACHE_ROOT || path.join(repoRoot(), ".cache/sources"),
    publishDelayMs: delay,
  };
}

/** Pasta de cache das fontes de um destino (a mesma da CLI: área, detalhes já lidos). */
export const sourceCacheDir = (config: WorkerConfig, destination: string) => path.join(config.sourceCacheRoot, destination);
