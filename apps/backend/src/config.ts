import path from "node:path";
import { repoRoot } from "@qe/content";
import { R2_MEDIA_ENV, r2MediaConfigFromEnv, type R2MediaConfig } from "@qe/media";
import { healthcheckUrlFromEnv, opsEnvFromEnv, telegramConfigFromEnv, type OpsEnv, type TelegramConfig } from "@qe/ops";

/**
 * Configuração do worker, lida do ambiente na subida. Falta de variável obrigatória derruba a subida
 * com a lista do que falta (melhor do que um job falhando horas depois).
 *
 * - `DATABASE_URL`: Postgres com o usuário `qe_worker`, conexão direta (sem PgBouncer).
 * - `REDIS_URL`: Redis do BullMQ (`redis://` ou `rediss://`), com AOF e `noeviction` (ADR-0007).
 * - `R2_MEDIA_PUBLIC_URL`: endereço público das fotos, exigido pela publicação quando há fotos.
 * - `R2_ENDPOINT`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` e `R2_MEDIA_BUCKET` (com a
 *   `R2_MEDIA_PUBLIC_URL`): envio de fotos (`media.ingest`). Sem elas, o job não é agendado.
 * - `ORS_API_KEY`: rotas a pé (`measure.route`). Sem ela, o job não é agendado.
 * - `OPENROUTER_API_KEY` e `MARITACA_API_KEY`: descrição por IA (`describe.property`, ADR-0015), pelo
 *   provedor de cada passada em `data/ia/descricao/config.yaml`. Sem nenhuma, o job não é agendado.
 * - `REVALIDATE_URL` e `REVALIDATE_SECRET`: revalidação do site; sem elas, fica pendente no banco
 *   e o teto de 24 h do ISR leva a versão ao ar.
 * - `QE_SOURCE_CACHE_ROOT`: pasta do cache das fontes (padrão `.cache/sources` na raiz do repo). No
 *   Railway, um volume: sem ele, cada deploy apaga os detalhes já lidos e a descoberta relê tudo.
 * - `QE_PUBLISH_DELAY_MS`: janela que junta as mudanças numa publicação (padrão 15 min).
 * - `TELEGRAM_BOT_TOKEN` e `TELEGRAM_CHAT_ID`: alertas no grupo do Telegram (ADR-0024). Sem eles, os
 *   alertas são gravados no banco e vão só para o log.
 * - `QE_ENV` (`production`, `staging`, `development`): abre cada mensagem. Obrigatório com o Telegram,
 *   para um alerta do staging nunca parecer da produção.
 * - `HEALTHCHECK_PING_URL`: vigia externo (Healthchecks.io, ADR-0024). Cada rodada do
 *   `sweeper.reconcile` manda um sinal de vida; sem sinal, o Healthchecks.io avisa. Sem ela, nada sai.
 */
export interface WorkerConfig {
  databaseUrl: string;
  redisUrl: string;
  mediaBaseUrl?: string;
  /** Envio de fotos ao R2; ausente = `media.ingest` desligado. */
  r2?: R2MediaConfig;
  /** Chave do openrouteservice; ausente = `measure.route` desligado. */
  orsApiKey?: string;
  /** Chave do OpenRouter; sem ela e sem a da Maritaca, `describe.property` fica desligado. */
  openRouterApiKey?: string;
  /** Chave da API da Maritaca, para a passada com `provedor: maritaca`. */
  maritacaApiKey?: string;
  revalidate?: { endpoint: string; secret: string };
  sourceCacheRoot: string;
  publishDelayMs: number;
  /** Grupo do Telegram dos alertas; ausente = só o log. */
  telegram?: TelegramConfig;
  env: OpsEnv;
  /** Sinal de vida do sweeper; ausente = sem vigia externo. */
  healthcheckUrl?: string;
}

export const DEFAULT_PUBLISH_DELAY_MS = 15 * 60_000;

/** Variáveis do R2 que só o envio de fotos usa (a `R2_MEDIA_PUBLIC_URL` também serve à publicação). */
const R2_UPLOAD_ENV = R2_MEDIA_ENV.filter((k) => k !== "R2_MEDIA_PUBLIC_URL");

export function loadWorkerConfig(env: NodeJS.ProcessEnv = process.env): WorkerConfig {
  const missing = ["DATABASE_URL", "REDIS_URL"].filter((k) => !env[k]);
  if (missing.length) throw new Error(`worker: faltam variáveis de ambiente: ${missing.join(", ")}`);
  const redisUrl = env.REDIS_URL!;
  if (!/^rediss?:\/\//.test(redisUrl)) throw new Error("worker: REDIS_URL deve começar com redis:// ou rediss://");
  if (!!env.REVALIDATE_URL !== !!env.REVALIDATE_SECRET) throw new Error("worker: REVALIDATE_URL e REVALIDATE_SECRET vão juntas");
  // Envio de fotos: as variáveis do R2 vão todas juntas (metade delas é erro de configuração).
  const r2Given = R2_UPLOAD_ENV.filter((k) => env[k]);
  if (r2Given.length && r2Given.length < R2_UPLOAD_ENV.length) {
    const absent = R2_MEDIA_ENV.filter((k) => !env[k]);
    throw new Error(`worker: o envio de fotos precisa de todas as variáveis do R2; faltam ${absent.join(", ")}`);
  }
  const delay = env.QE_PUBLISH_DELAY_MS ? Number(env.QE_PUBLISH_DELAY_MS) : DEFAULT_PUBLISH_DELAY_MS;
  if (!Number.isFinite(delay) || delay < 0) throw new Error("worker: QE_PUBLISH_DELAY_MS deve ser um número de milissegundos ≥ 0");
  const telegram = withPrefix(() => telegramConfigFromEnv(env));
  if (telegram && !env.QE_ENV) throw new Error("worker: com o Telegram, QE_ENV é obrigatório (production, staging ou development)");
  return {
    databaseUrl: env.DATABASE_URL!,
    redisUrl,
    mediaBaseUrl: env.R2_MEDIA_PUBLIC_URL || undefined,
    r2: r2Given.length ? r2MediaConfigFromEnv(env) : undefined,
    orsApiKey: env.ORS_API_KEY || undefined,
    openRouterApiKey: env.OPENROUTER_API_KEY || undefined,
    maritacaApiKey: env.MARITACA_API_KEY || undefined,
    revalidate: env.REVALIDATE_URL ? { endpoint: env.REVALIDATE_URL, secret: env.REVALIDATE_SECRET! } : undefined,
    sourceCacheRoot: env.QE_SOURCE_CACHE_ROOT || path.join(repoRoot(), ".cache/sources"),
    publishDelayMs: delay,
    telegram,
    env: withPrefix(() => opsEnvFromEnv(env)),
    healthcheckUrl: withPrefix(() => healthcheckUrlFromEnv(env)),
  };
}

function withPrefix<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    throw new Error(`worker: ${(e as Error).message}`);
  }
}

/** Pasta de cache das fontes de um destino (a mesma da CLI: área, detalhes já lidos). */
export const sourceCacheDir = (config: WorkerConfig, destination: string) => path.join(config.sourceCacheRoot, destination);
