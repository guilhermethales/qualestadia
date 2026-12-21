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

/**
 * R2 pelas variáveis `R2_ENDPOINT`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_MEDIA_BUCKET` e
 * `R2_MEDIA_PUBLIC_URL`. O token só precisa de leitura e escrita de objetos nos buckets.
 */
export function r2StoreFromEnv(env: NodeJS.ProcessEnv = process.env): MediaStore {
  const need = ["R2_ENDPOINT", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_MEDIA_BUCKET", "R2_MEDIA_PUBLIC_URL"] as const;
  const missing = need.filter((k) => !env[k]);
  if (missing.length) throw new Error(`R2 not configured: missing ${missing.join(", ")}`);
  const client = new S3Client({
    region: "auto",
    endpoint: env.R2_ENDPOINT,
    credentials: { accessKeyId: env.R2_ACCESS_KEY_ID!, secretAccessKey: env.R2_SECRET_ACCESS_KEY! },
  });
  const bucket = env.R2_MEDIA_BUCKET!;
  const base = env.R2_MEDIA_PUBLIC_URL!.replace(/\/+$/, "");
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
