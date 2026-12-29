import { afterEach, beforeEach, expect, it, vi } from "vitest";

const runBackup = vi.hoisted(() => vi.fn());
vi.mock("@qe/backup", async (original) => ({ ...(await original<typeof import("@qe/backup")>()), runBackup }));
const { backupRunCommand } = await import("./backup");

const PING = "https://hc-ping.com/uuid-secreto";
const report = { id: "20261229T082300Z", bytes: 28_700_000, tables: 49, dumpSeconds: 20, verifySeconds: 30, removed: [] };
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

it("rodada que falha manda /fail, sai com erro e não mostra credencial", async () => {
  runBackup.mockRejectedValue(new Error('connection to server at "banco.proxy.rlwy.net" (66.33.22.11) failed for user "qe_backup" senha-longa'));
  await backupRunCommand();
  expect(pings).toEqual([{ url: `${PING}/fail`, body: 'backup falhou: connection to server at "***" (***) failed for user "***" ***' }]);
  expect(process.exitCode).toBe(1);
  expect(output.join("\n")).not.toMatch(/banco|66\.33|qe_backup|senha/);
});

it("configuração incompleta também avisa, sem copiar nada", async () => {
  runBackup.mockClear();
  vi.stubEnv("BACKUP_R2_BUCKET", "");
  await backupRunCommand();
  expect(runBackup).not.toHaveBeenCalled();
  expect(pings).toEqual([{ url: `${PING}/fail`, body: "backup falhou: backup store not configured: missing BACKUP_R2_BUCKET" }]);
});

it("na Action, recusa rodar sem quem avise", async () => {
  vi.stubEnv("HEALTHCHECK_PING_URL", "");
  vi.stubEnv("GITHUB_ACTIONS", "true");
  await expect(backupRunCommand()).rejects.toThrow(/BACKUP_HEALTHCHECK_PING_URL/);
});
