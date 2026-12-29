import { DeleteObjectCommand, GetObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import type { BackupStoreConfig } from "./config";

/** Onde ficam as cópias: um bucket privado, sem endereço público. */
export interface BackupStore {
  put(key: string, body: Uint8Array | string): Promise<void>;
  get(key: string): Promise<Uint8Array>;
  list(prefix: string): Promise<{ key: string; size: number }[]>;
  delete(key: string): Promise<void>;
}

/** R2, ou qualquer armazenamento compatível com S3 (nos testes, um local). */
export function s3Store(config: BackupStoreConfig): BackupStore {
  const client = new S3Client({
    region: "auto",
    endpoint: config.endpoint,
    // O R2 aceita as duas formas; um armazenamento local não tem um subdomínio por bucket.
    forcePathStyle: true,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
  });
  const Bucket = config.bucket;
  return {
    async put(key, body) {
      await client.send(new PutObjectCommand({ Bucket, Key: key, Body: body, ContentType: key.endsWith(".json") ? "application/json" : "application/octet-stream" }));
    },
    async get(key) {
      const res = await client.send(new GetObjectCommand({ Bucket, Key: key }));
      return res.Body!.transformToByteArray();
    },
    async list(prefix) {
      const objects: { key: string; size: number }[] = [];
      let token: string | undefined;
      do {
        const res = await client.send(new ListObjectsV2Command({ Bucket, Prefix: prefix, ContinuationToken: token }));
        for (const o of res.Contents ?? []) objects.push({ key: o.Key!, size: o.Size ?? 0 });
        token = res.IsTruncated ? res.NextContinuationToken : undefined;
      } while (token);
      return objects;
    },
    async delete(key) {
      await client.send(new DeleteObjectCommand({ Bucket, Key: key }));
    },
  };
}
