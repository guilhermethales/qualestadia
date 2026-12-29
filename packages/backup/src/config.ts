/**
 * Configuração do backup (ADR-0050). As variáveis do R2 são próprias (`BACKUP_R2_*`): o token do
 * worker, que escreve nas fotos, não alcança as cópias, e o do backup não alcança as fotos.
 */
export interface BackupStoreConfig {
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
}

export const BACKUP_R2_ENV = ["BACKUP_R2_ENDPOINT", "BACKUP_R2_BUCKET", "BACKUP_R2_ACCESS_KEY_ID", "BACKUP_R2_SECRET_ACCESS_KEY"] as const;

type Env = Record<string, string | undefined>;

export function backupStoreConfigFromEnv(env: Env): BackupStoreConfig {
  const missing = BACKUP_R2_ENV.filter((k) => !env[k]);
  if (missing.length) throw new Error(`backup store not configured: missing ${missing.join(", ")}`);
  const bucket = env.BACKUP_R2_BUCKET!;
  // O bucket de mídia é público (midia.qualestadia.com.br): uma cópia do banco ali ficaria aberta.
  if (bucket === env.R2_MEDIA_BUCKET || !/(^|-)backup(-|$)/.test(bucket)) {
    throw new Error("BACKUP_R2_BUCKET must be a dedicated private bucket with 'backup' in its name, never the media or evidence bucket");
  }
  return { endpoint: env.BACKUP_R2_ENDPOINT!, bucket, accessKeyId: env.BACKUP_R2_ACCESS_KEY_ID!, secretAccessKey: env.BACKUP_R2_SECRET_ACCESS_KEY! };
}

export interface SourceDatabase {
  host: string;
  port: string;
  user: string;
  password: string;
  database: string;
  local: boolean;
}

export function parseDatabaseUrl(url: string): SourceDatabase {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new Error("DATABASE_URL is not a valid URL"); // sem a URL na mensagem: ela traz a senha
  }
  return {
    host: u.hostname,
    port: u.port || "5432",
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    database: decodeURIComponent(u.pathname.slice(1)),
    local: ["localhost", "127.0.0.1"].includes(u.hostname),
  };
}

/**
 * Tira credenciais e endereços de um texto. O log da Action é público e o GitHub só mascara o valor
 * inteiro do secret: o libpq e o SDK citam pedaços dele (host, usuário, bucket).
 */
export function redactor(env: Env): (text: string) => string {
  const values = new Set<string>();
  const add = (v: string | undefined) => {
    if (v && v.length >= 4) values.add(v);
  };
  for (const k of [...BACKUP_R2_ENV, "DATABASE_URL", "HEALTHCHECK_PING_URL"]) {
    const v = env[k];
    add(v);
    if (!v?.includes("://")) continue;
    try {
      const u = new URL(v);
      for (const part of [u.host, u.hostname, u.username, u.password, decodeURIComponent(u.username), decodeURIComponent(u.password)]) add(part);
    } catch {
      // valor inválido: já foi incluído inteiro
    }
  }
  const longestFirst = [...values].sort((a, b) => b.length - a.length);
  return (text) => longestFirst.reduce((t, v) => t.split(v).join("***"), text).replace(/\b\d{1,3}(\.\d{1,3}){3}\b/g, "***");
}
