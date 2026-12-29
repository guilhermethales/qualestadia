import { describe, expect, it } from "vitest";
import { backupStoreConfigFromEnv, parseDatabaseUrl, redactor } from "./config";

const env = {
  BACKUP_R2_ENDPOINT: "https://conta123.r2.cloudflarestorage.com",
  BACKUP_R2_BUCKET: "qe-backup-production",
  BACKUP_R2_ACCESS_KEY_ID: "AKIDEXEMPLO",
  BACKUP_R2_SECRET_ACCESS_KEY: "segredo-do-r2",
};

describe("bucket das cópias", () => {
  it("aceita só um bucket dedicado", () => {
    expect(backupStoreConfigFromEnv(env).bucket).toBe("qe-backup-production");
    for (const bucket of ["qe-media-production", "qa-media-staging", "qe-evidence-production", "backups"]) {
      expect(() => backupStoreConfigFromEnv({ ...env, BACKUP_R2_BUCKET: bucket })).toThrow(/dedicated private bucket/);
    }
    expect(() => backupStoreConfigFromEnv({ ...env, R2_MEDIA_BUCKET: env.BACKUP_R2_BUCKET })).toThrow(/dedicated private bucket/);
  });

  it("não usa as credenciais das fotos no lugar das que faltam", () => {
    expect(() => backupStoreConfigFromEnv({ R2_ENDPOINT: "https://x", R2_ACCESS_KEY_ID: "a", R2_SECRET_ACCESS_KEY: "b", R2_MEDIA_BUCKET: "qe-media-production" })).toThrow(
      "missing BACKUP_R2_ENDPOINT, BACKUP_R2_BUCKET, BACKUP_R2_ACCESS_KEY_ID, BACKUP_R2_SECRET_ACCESS_KEY",
    );
  });
});

describe("credenciais fora do log", () => {
  it("tira a URL inteira e cada pedaço dela, até com a senha codificada", () => {
    const redact = redactor({ ...env, DATABASE_URL: "postgres://qe_backup:s%40nha-longa@banco.proxy.rlwy.net:15140/railway", HEALTHCHECK_PING_URL: "https://hc-ping.com/uuid-secreto" });
    const text = redact(
      'connection to server at "banco.proxy.rlwy.net" (66.33.22.11), port 15140 failed: password authentication failed for user "qe_backup" s@nha-longa s%40nha-longa conta123.r2.cloudflarestorage.com qe-backup-production AKIDEXEMPLO segredo-do-r2 https://hc-ping.com/uuid-secreto',
    );
    for (const leak of ["banco", "66.33", "qe_backup", "nha-longa", "conta123", "qe-backup", "AKID", "segredo", "uuid-secreto"]) expect(text).not.toContain(leak);
    expect(text).toContain("password authentication failed");
  });

  it("URL inválida não aparece no erro", () => {
    expect(() => parseDatabaseUrl("postgres//senha")).toThrow(/^DATABASE_URL is not a valid URL$/);
  });
});
