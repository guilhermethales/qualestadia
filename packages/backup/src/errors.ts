import postgres from "postgres";

/**
 * O que pode sair de uma falha (ADR-0050). O log da Action é público, e o erro do Postgres cita linhas
 * inteiras do banco (`DETAIL`, `CONTEXT`). Por isso nenhum texto de erro é repassado, nem limpo: a
 * mensagem é montada só com o que está neste arquivo. Etapa, motivo de uma lista fixa, código no
 * formato conhecido e nome de tabela que já está no catálogo da origem. O resto vira "unexpected error".
 */
export type Stage = "configuration" | "connect to the source" | "dump" | "read the source" | "upload" | "download" | "start the sandbox" | "restore" | "compare" | "mark as verified" | "clean up";

export class BackupError extends Error {
  readonly stage: Stage;
  /** `reason` é público: só texto fixo, códigos conferidos e nomes do catálogo. */
  constructor(stage: Stage, reason: string) {
    super(`${stage}: ${reason}`);
    this.stage = stage;
  }
}

/** Roda uma etapa e troca qualquer erro pela descrição pública dele. */
export async function inStage<T>(stage: Stage, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (e) {
    throw e instanceof BackupError ? e : new BackupError(stage, describeError(e));
  }
}

/** Mensagem para o log e o aviso. Erro que não passou por uma etapa não leva nenhum texto dele. */
export const publicMessage = (e: unknown) => (e instanceof BackupError ? e.message : "unexpected error");

const NETWORK_CODES = ["ECONNREFUSED", "ECONNRESET", "ENOTFOUND", "EAI_AGAIN", "ETIMEDOUT", "EPIPE", "EHOSTUNREACH", "CONNECT_TIMEOUT", "CONNECTION_CLOSED", "CONNECTION_ENDED", "CONNECTION_DESTROYED", "ENOENT", "ENOSPC"];
const S3_CODES = ["NoSuchBucket", "NoSuchKey", "AccessDenied", "InvalidAccessKeyId", "SignatureDoesNotMatch", "RequestTimeTooSkewed", "SlowDown", "ServiceUnavailable", "InternalError", "TimeoutError", "EntityTooLarge"];

/** Só o código do erro. Do que não é Postgres, rede ou S3 conhecido, nada. */
function describeError(e: unknown): string {
  if (e instanceof postgres.PostgresError) return /^[0-9A-Z]{5}$/.test(e.code) ? `postgres error ${e.code}` : "postgres error";
  const { code, name, $metadata } = (e ?? {}) as { code?: unknown; name?: unknown; $metadata?: { httpStatusCode?: unknown } };
  const status = $metadata?.httpStatusCode;
  const known = NETWORK_CODES.find((c) => c === code) ?? S3_CODES.find((c) => c === name);
  return [known ?? "unexpected error", ...(Number.isInteger(status) ? [`HTTP ${status}`] : [])].join(", ");
}

/** Motivos reconhecidos na saída do `pg_dump`, do `pg_restore` e do Docker. Só o rótulo é publicado. */
const TOOL_REASONS: [RegExp, string][] = [
  [/could not create unique index|duplicate key value/, "duplicate key"],
  [/violates check constraint/, "check constraint violated"],
  [/violates foreign key constraint/, "foreign key violated"],
  [/violates not-null constraint/, "not-null constraint violated"],
  [/COPY failed for table/, "row rejected"],
  [/permission denied/, "permission denied"],
  [/password authentication failed/, "password authentication failed"],
  [/server version mismatch/, "server is newer than pg_dump"],
  [/lock timeout|could not obtain lock/, "table locked by another session"],
  [/could not import the requested snapshot/, "snapshot lost"],
  [/could not translate host name|connection to server .* failed|server closed the connection/, "connection failed"],
  [/extension .* is not available/, "extension not available in the image"],
  [/role .* does not exist/, "missing role"],
  [/No space left on device/, "disk full"],
  [/toomanyrequests|pull access denied|manifest unknown/, "image not available"],
];

/**
 * Falha de um comando. O nome da tabela só sai se for igual a um de `tables` (o catálogo da origem):
 * o que se publica vem da lista, nunca da saída do comando.
 */
export function toolError(stage: Stage, tool: string, exitCode: number | null, output: string, tables: string[]): BackupError {
  const reason = TOOL_REASONS.find(([pattern]) => pattern.test(output))?.[1] ?? "unexpected error";
  const cited = new Set([...output.matchAll(/\b(?:table(?: only)?|relation|on) "?([a-z_][a-z0-9_.]*)/gi)].map((m) => m[1]!));
  const exact = tables.filter((t) => cited.has(t));
  // O pg_restore às vezes cita a tabela sem o esquema, e o mesmo nome existe em `public` e `pub`.
  const table = (exact.length ? exact : tables.filter((t) => cited.has(t.slice(t.indexOf(".") + 1)))).join(" or ");
  return new BackupError(stage, `${tool} exited with ${exitCode ?? "a signal"} (${reason}${table ? `, table ${table}` : ""})`);
}
