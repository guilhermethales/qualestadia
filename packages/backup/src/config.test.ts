import { describe, expect, it } from "vitest";
import { backupEnvFromEnv, backupStoreConfigFromEnv, parseDatabaseUrl } from "./config";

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

describe("ambiente e endereço", () => {
  it("QE_ENV não tem padrão: a cópia da produção não vai parar em development/", () => {
    expect(backupEnvFromEnv({ QE_ENV: "production" })).toBe("production");
    for (const QE_ENV of [undefined, "", "producao"]) expect(() => backupEnvFromEnv({ QE_ENV })).toThrow(/QE_ENV must be/);
  });

  it("URL inválida não aparece no erro", () => {
    expect(() => parseDatabaseUrl("postgres//senha")).toThrow(/^configuration: DATABASE_URL is not a valid URL$/);
  });
});
