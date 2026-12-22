/**
 * Envio dos alertas (ADR-0024). Quem gera o alerta não sabe o canal: grava no banco, e o envio passa
 * por um `Notifier`. Hoje, um bot do Telegram num grupo; sem o bot configurado, só o log.
 */

/** Limite do Telegram por mensagem (caracteres). As mensagens são montadas abaixo dele. */
export const MAX_MESSAGE_LENGTH = 4096;

export interface Notifier {
  /** Nome do canal, para o log. */
  readonly channel: string;
  /** Envia uma mensagem em HTML do Telegram (`<b>`, `<i>`, `<code>`), com até `MAX_MESSAGE_LENGTH` caracteres. */
  send(html: string): Promise<void>;
}

/** Envio recusado ou falho. `retryAfterS`: o Telegram pediu para esperar (limite de mensagens). */
export class NotifyError extends Error {
  constructor(
    message: string,
    readonly retryAfterS?: number,
  ) {
    super(message);
    this.name = "NotifyError";
  }
}

export interface TelegramConfig {
  botToken: string;
  /** Id do grupo (negativo; supergrupo começa com -100). */
  chatId: string;
}

export interface TelegramOptions {
  fetch?: typeof fetch;
  timeoutMs?: number;
}

/**
 * Bot do Telegram (`sendMessage`). O token vai no endereço da API: nenhuma mensagem de erro o repete.
 * Sem prévia de links, para a mensagem não crescer com o cartão do site.
 */
export function telegramNotifier(config: TelegramConfig, opts: TelegramOptions = {}): Notifier {
  const doFetch = opts.fetch ?? fetch;
  const url = `https://api.telegram.org/bot${config.botToken}/sendMessage`;
  const scrub = (s: string) => s.split(config.botToken).join("<token>");
  return {
    channel: "telegram",
    async send(html) {
      let res: Response;
      try {
        res = await doFetch(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ chat_id: config.chatId, text: html, parse_mode: "HTML", link_preview_options: { is_disabled: true } }),
          signal: AbortSignal.timeout(opts.timeoutMs ?? 15_000),
        });
      } catch (e) {
        const cause = e instanceof Error ? (e.cause instanceof Error ? `${e.message}: ${e.cause.message}` : e.message) : String(e);
        throw new NotifyError(`telegram: ${scrub(cause)}`);
      }
      const body = (await res.json().catch(() => null)) as { ok?: boolean; description?: string; parameters?: { retry_after?: number } } | null;
      if (res.ok && body?.ok) return;
      const why = body?.description ?? `HTTP ${res.status}`;
      throw new NotifyError(`telegram: ${scrub(why)}`, body?.parameters?.retry_after);
    },
  };
}

/** Sem canal configurado (local, testes): a mensagem vai para o log, sem as marcas do HTML. */
export function logNotifier(log: (line: string) => void): Notifier {
  return {
    channel: "log",
    async send(html) {
      log(htmlToText(html));
    },
  };
}

export const TELEGRAM_ENV = ["TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_ID"] as const;

/** Bot do Telegram a partir do ambiente. As duas variáveis vão juntas; nenhuma = sem Telegram. */
export function telegramConfigFromEnv(env: NodeJS.ProcessEnv): TelegramConfig | undefined {
  const given = TELEGRAM_ENV.filter((k) => env[k]);
  if (!given.length) return undefined;
  if (given.length < TELEGRAM_ENV.length) throw new Error(`TELEGRAM_BOT_TOKEN e TELEGRAM_CHAT_ID vão juntas; falta ${TELEGRAM_ENV.filter((k) => !env[k]).join(", ")}`);
  return { botToken: env.TELEGRAM_BOT_TOKEN!, chatId: env.TELEGRAM_CHAT_ID! };
}

export type OpsEnv = "production" | "staging" | "development";
const OPS_ENVS: readonly OpsEnv[] = ["production", "staging", "development"];

/** Ambiente (`QE_ENV`, o mesmo do site), que abre toda mensagem. Sem ele, a máquina local. */
export function opsEnvFromEnv(env: NodeJS.ProcessEnv): OpsEnv {
  const raw = env.QE_ENV || "development";
  if (!OPS_ENVS.includes(raw as OpsEnv)) throw new Error(`QE_ENV inválido: "${raw}". Use production, staging ou development.`);
  return raw as OpsEnv;
}

/** Como o ambiente aparece no começo de cada mensagem. */
export const ENV_LABEL: Record<OpsEnv, string> = { production: "produção", staging: "staging", development: "local" };

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function htmlToText(html: string): string {
  return html.replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}
