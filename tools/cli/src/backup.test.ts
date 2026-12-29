import { afterEach, beforeEach, expect, it, vi } from "vitest";

const runBackup = vi.hoisted(() => vi.fn());
vi.mock("@qe/backup", async (original) => ({ ...(await original<typeof import("@qe/backup")>()), runBackup }));
const { BackupError } = await import("@qe/backup");
const { backupRunCommand } = await import("./backup");

const PING = "https://hc-ping.com/uuid-secreto";
const report = { id: "20261229T082300Z", bytes: 28_700_000, tables: 49, dumpSeconds: 20, verifySeconds: 30, cleanup: { removed: [], failed: [] } };
let output: string[];
let pings: { url: string; body: string }[];

beforeEach(() => {
  output = [];
  pings = [];
  for (const stream of ["log", "error"] as const) vi.spyOn(console, stream).mockImplementation((line) => void output.push(String(line)));
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => (pings.push({ url, body: String(init.body) }), new Response()));
  vi.stubEnv("QE_ENV", "production");
  vi.stubEnv("DATABASE_URL", "postgres://qe_backup:senha-longa@banco.proxy.rlwy.net:15140/railway");
  vi.stubEnv("BACKUP_R2_ENDPOINT", "https://conta123.r2.cloudflarestorage.com");
  vi.stubEnv("BACKUP_R2_BUCKET", "qe-backup-production");
  vi.stubEnv("BACKUP_R2_ACCESS_KEY_ID", "AKIDEXEMPLO");
  vi.stubEnv("BACKUP_R2_SECRET_ACCESS_KEY", "segredo-do-r2");
  vi.stubEnv("HEALTHCHECK_PING_URL", PING);
  vi.stubEnv("GITHUB_OUTPUT", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  process.exitCode = undefined;
});

it("rodada boa manda o sinal de vida com o resumo", async () => {
  runBackup.mockResolvedValue(report);
  await backupRunCommand();
  expect(pings).toEqual([{ url: PING, body: "backup 20261229T082300Z: 28.7 MB, 49 tabelas, cópia em 20 s, restauração conferida em 30 s, 0 vencida(s) apagada(s)" }]);
  expect(process.exitCode).toBeUndefined();
});

it("rodada que falha manda /fail só com o que a etapa publica", async () => {
  runBackup.mockRejectedValue(new BackupError("dump", "pg_dump exited with 1 (permission denied)"));
  await backupRunCommand();
  expect(pings).toEqual([{ url: `${PING}/fail`, body: "backup falhou: dump: pg_dump exited with 1 (permission denied)" }]);
  expect(process.exitCode).toBe(1);
});

it("erro que não passou por uma etapa não leva nada do texto dele", async () => {
  runBackup.mockRejectedValue(new Error('Failing row contains (1, hospede.ficticio@example.com) at "banco.proxy.rlwy.net" senha-longa'));
  await backupRunCommand();
  expect(output).toEqual(["ERRO unexpected error"]);
  expect(pings).toEqual([{ url: `${PING}/fail`, body: "backup falhou: unexpected error" }]);
});

it("limpeza que falha diz que a cópia está boa", async () => {
  runBackup.mockResolvedValue({ ...report, cleanup: { removed: [], failed: ["20261101T082300Z"], error: new BackupError("clean up", "AccessDenied, HTTP 403") } });
  await backupRunCommand();
  expect(pings).toHaveLength(1);
  expect(pings[0]!.url).toBe(`${PING}/fail`);
  expect(pings[0]!.body).toMatch(/^backup 20261229T082300Z: .*A cópia está boa, mas a limpeza das vencidas falhou: clean up: AccessDenied, HTTP 403; 1 cópia\(s\)/);
  expect(pings[0]!.body).not.toContain("backup falhou");
  expect(process.exitCode).toBe(1);
});

it("sem QE_ENV, não copia: a pasta do bucket não tem padrão", async () => {
  runBackup.mockClear();
  vi.stubEnv("QE_ENV", "");
  await backupRunCommand();
  expect(runBackup).not.toHaveBeenCalled();
  expect(output[0]).toMatch(/QE_ENV must be/);
});

it("aviso que não sai é tentado de novo, sem mostrar a URL", async () => {
  runBackup.mockResolvedValue(report);
  let attempts = 0;
  vi.stubGlobal("fetch", async () => {
    attempts++;
    throw new Error(`falha em ${PING}`);
  });
  await backupRunCommand({ pingRetryMs: 0 });
  expect(attempts).toBe(3);
  expect(output.at(-1)).toBe("o aviso ao Healthchecks.io não saiu");
  expect(output.join()).not.toContain("uuid-secreto");
});

it("configuração incompleta também avisa, sem copiar nada", async () => {
  runBackup.mockClear();
  vi.stubEnv("BACKUP_R2_BUCKET", "");
  await backupRunCommand();
  expect(runBackup).not.toHaveBeenCalled();
  expect(pings).toEqual([{ url: `${PING}/fail`, body: "backup falhou: configuration: missing BACKUP_R2_BUCKET" }]);
});

it("na Action, recusa rodar sem quem avise", async () => {
  vi.stubEnv("HEALTHCHECK_PING_URL", "");
  vi.stubEnv("GITHUB_ACTIONS", "true");
  await expect(backupRunCommand()).rejects.toThrow(/BACKUP_HEALTHCHECK_PING_URL/);
});
