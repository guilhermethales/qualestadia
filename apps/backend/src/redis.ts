import type { ConnectionOptions } from "bullmq";
import { Redis } from "ioredis";

/**
 * Conexão do BullMQ. `family: 0` resolve IPv4 e IPv6 (a rede privada do Railway é só IPv6);
 * `maxRetriesPerRequest: null` é exigido pelos workers do BullMQ (comando bloqueante não desiste).
 */
export const bullConnection = (redisUrl: string): ConnectionOptions => ({ url: redisUrl, family: 0, maxRetriesPerRequest: null });

/** O que a checagem precisa do cliente (o ioredis tem; os testes passam um falso). */
export interface ConfigReader {
  call(command: string, ...args: string[]): Promise<unknown>;
}

/**
 * Redis que descarta chaves ou perde as escritas ao reiniciar perde jobs em silêncio (ADR-0007): o
 * worker só sobe com `maxmemory-policy noeviction` e AOF ligado. Devolve os problemas; vazio = ok.
 */
export async function redisDurabilityProblems(client: ConfigReader): Promise<string[]> {
  const get = async (key: string) => {
    const r = (await client.call("CONFIG", "GET", key)) as unknown;
    // Resposta em lista [chave, valor] (RESP2) ou objeto { chave: valor } (RESP3).
    if (Array.isArray(r)) return String(r[1] ?? "");
    if (r && typeof r === "object") return String((r as Record<string, unknown>)[key] ?? "");
    return "";
  };
  const problems: string[] = [];
  const policy = await get("maxmemory-policy");
  if (policy !== "noeviction") problems.push(`maxmemory-policy é "${policy || "?"}", precisa ser "noeviction"`);
  const aof = await get("appendonly");
  if (aof !== "yes") problems.push(`appendonly é "${aof || "?"}", precisa ser "yes" (AOF)`);
  return problems;
}

/** Confere o Redis de verdade na subida; lança erro com o que corrigir. */
export async function assertDurableRedis(redisUrl: string): Promise<void> {
  const client = new Redis(redisUrl, { family: 0, lazyConnect: true, maxRetriesPerRequest: 2, connectTimeout: 10_000 });
  try {
    await client.connect();
    const problems = await redisDurabilityProblems(client);
    if (problems.length)
      throw new Error(
        `Redis sem persistência garantida (ADR-0007): ${problems.join("; ")}. ` +
          "Suba o redis-server com --appendonly yes --maxmemory-policy noeviction.",
      );
  } finally {
    client.disconnect();
  }
}
