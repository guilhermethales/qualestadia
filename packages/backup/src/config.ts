import { BackupError } from "./errors";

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
  if (missing.length) throw new BackupError("configuration", `missing ${missing.join(", ")}`);
  const bucket = env.BACKUP_R2_BUCKET!;
  // O bucket de mídia é público (midia.qualestadia.com.br): uma cópia do banco ali ficaria aberta.
  if (bucket === env.R2_MEDIA_BUCKET || !/(^|-)backup(-|$)/.test(bucket)) {
    throw new BackupError("configuration", "BACKUP_R2_BUCKET must be a dedicated private bucket with 'backup' in its name, never the media or evidence bucket");
  }
  return { endpoint: env.BACKUP_R2_ENDPOINT!, bucket, accessKeyId: env.BACKUP_R2_ACCESS_KEY_ID!, secretAccessKey: env.BACKUP_R2_SECRET_ACCESS_KEY! };
}

/** Pasta no bucket. Sem padrão: uma cópia da produção guardada como `development` sairia da lista e da limpeza. */
export function backupEnvFromEnv(env: Env): string {
  const value = env.QE_ENV;
  if (value !== "production" && value !== "staging" && value !== "development") throw new BackupError("configuration", "QE_ENV must be production, staging or development");
  return value;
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
    throw new BackupError("configuration", "DATABASE_URL is not a valid URL"); // sem a URL na mensagem: ela traz a senha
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
