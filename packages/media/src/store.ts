import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";

/**
 * Onde ficam os originais aprovados (ADR-0009): o bucket público de mídia no R2. A chave é o sha256
 * do arquivo, então não muda com junção de hospedagens e o mesmo arquivo nunca é enviado duas vezes
 * com nomes diferentes.
 */
export interface MediaStore {
  put(key: string, body: Uint8Array, contentType: string): Promise<void>;
  /** Endereço público do objeto (para conferência; o site monta o seu pela publicação). */
  publicUrl(key: string): string;
}

export const storageKeyFor = (contentHash: string, ext: string) => `media/${contentHash}.${ext}`;

/** Acesso ao bucket de mídia no R2. O token só precisa de leitura e escrita de objetos nos buckets. */
export interface R2MediaConfig {
  endpoint: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  publicUrl: string;
}

/** Variáveis do R2 de mídia, na ordem dos campos de `R2MediaConfig`. */
export const R2_MEDIA_ENV = ["R2_ENDPOINT", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_MEDIA_BUCKET", "R2_MEDIA_PUBLIC_URL"] as const;

/** Configuração do R2 pelas variáveis `R2_MEDIA_ENV`; lança erro com as que faltam. */
export function r2MediaConfigFromEnv(env: NodeJS.ProcessEnv = process.env): R2MediaConfig {
  const missing = R2_MEDIA_ENV.filter((k) => !env[k]);
  if (missing.length) throw new Error(`R2 not configured: missing ${missing.join(", ")}`);
  return {
    endpoint: env.R2_ENDPOINT!,
    accessKeyId: env.R2_ACCESS_KEY_ID!,
    secretAccessKey: env.R2_SECRET_ACCESS_KEY!,
    bucket: env.R2_MEDIA_BUCKET!,
    publicUrl: env.R2_MEDIA_PUBLIC_URL!,
  };
}

/** R2 pelas variáveis `R2_ENDPOINT`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_MEDIA_BUCKET` e `R2_MEDIA_PUBLIC_URL`. */
export const r2StoreFromEnv = (env: NodeJS.ProcessEnv = process.env): MediaStore => r2Store(r2MediaConfigFromEnv(env));

export function r2Store(config: R2MediaConfig): MediaStore {
  const client = new S3Client({
    region: "auto",
    endpoint: config.endpoint,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
  });
  const bucket = config.bucket;
  const base = config.publicUrl.replace(/\/+$/, "");
  return {
    async put(key, body, contentType) {
      await client.send(
        new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType, CacheControl: "public, max-age=31536000, immutable" }),
      );
    },
    publicUrl: (key) => `${base}/${key}`,
  };
}

/** Armazenamento em memória, para testes e prévia (`--dry-run`). */
export function memoryStore(base = "https://media.test"): MediaStore & { objects: Map<string, { body: Uint8Array; contentType: string }> } {
  const objects = new Map<string, { body: Uint8Array; contentType: string }>();
  return {
    objects,
    async put(key, body, contentType) {
      objects.set(key, { body, contentType });
    },
    publicUrl: (key) => `${base}/${key}`,
  };
}
