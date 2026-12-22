/**
 * Vigia externo (ADR-0024): ao fim de cada rodada do `sweeper.reconcile`, o worker manda um sinal de
 * vida ao Healthchecks.io. Se os sinais param (worker caído, travado, sem Redis ou sem banco), o
 * próprio Healthchecks.io avisa no grupo, porque o nosso bot cala junto com o worker. Rodada que
 * falhou manda `/fail`, e o aviso sai na hora.
 *
 * A URL (`HEALTHCHECK_PING_URL`, `https://hc-ping.com/<uuid>`) é uma credencial: quem a tem consegue
 * mandar sinal. Só ela sai daqui, com um resumo curto da rodada; nenhum dado do projeto.
 */

/** Tamanho máximo do corpo aceito pelo Healthchecks.io (o excedente é descartado). */
const MAX_BODY = 10_000;

export function healthcheckUrlFromEnv(env: Record<string, string | undefined>): string | undefined {
  const url = env.HEALTHCHECK_PING_URL;
  if (!url) return undefined;
  if (!/^https:\/\/\S+$/.test(url)) throw new Error("HEALTHCHECK_PING_URL deve ser um endereço https://");
  return url.replace(/\/+$/, "");
}

export interface PingOptions {
  fetch?: typeof fetch;
  timeoutMs?: number;
}

/** Sinal de vida (`ok`) ou de falha. Nunca lança: o vigia não pode derrubar a rodada. */
export async function pingHealthcheck(url: string, status: "ok" | "fail", body: string, opts: PingOptions = {}): Promise<{ ok: boolean; error?: string }> {
  const doFetch = opts.fetch ?? fetch;
  try {
    const res = await doFetch(status === "fail" ? `${url}/fail` : url, {
      method: "POST",
      headers: { "Content-Type": "text/plain; charset=utf-8" },
      body: body.slice(0, MAX_BODY),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000),
    });
    return res.ok ? { ok: true } : { ok: false, error: `HTTP ${res.status}` };
  } catch (e) {
    // A mensagem do fetch pode trazer a URL, que é credencial.
    return { ok: false, error: (e instanceof Error ? e.message : String(e)).split(url).join("<HEALTHCHECK_PING_URL>") };
  }
}
