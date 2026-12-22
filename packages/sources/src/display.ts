import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";

/**
 * Tela para o Chrome com janela (ADR-0027, E2): a busca com datas do Booking só responde a um Chrome
 * que não seja headless. No Mac e em Linux com tela, usa a tela que existe. No worker (Linux sem
 * `DISPLAY`), sobe um Xvfb uma vez por processo e o encerra na saída.
 */

let xvfb: { proc: ChildProcess; display: string } | undefined;

const socketOf = (n: number) => `/tmp/.X11-unix/X${n}`;

async function waitFor(check: () => boolean, ms: number): Promise<boolean> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (check()) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return check();
}

/** Variáveis de ambiente para o Chrome com janela: `{}` se já há tela; senão, o `DISPLAY` do Xvfb. */
export async function displayEnv(): Promise<Record<string, string>> {
  if (process.platform !== "linux" || process.env.DISPLAY) return {};
  if (xvfb && xvfb.proc.exitCode === null) return { DISPLAY: xvfb.display };
  let n = 99;
  while (existsSync(socketOf(n)) && n < 140) n++;
  const display = `:${n}`;
  const proc = spawn("Xvfb", [display, "-screen", "0", "1366x900x24", "-nolisten", "tcp"], { stdio: "ignore" });
  const failed = new Promise<Error>((resolve) => proc.once("error", resolve));
  const ready = waitFor(() => existsSync(socketOf(n)), 10_000);
  const result = await Promise.race([ready, failed]);
  if (result instanceof Error) throw new Error(`Xvfb did not start (install the xvfb package): ${result.message}`);
  if (!result) {
    proc.kill();
    throw new Error(`Xvfb did not open display ${display} within 10 s`);
  }
  process.once("exit", () => proc.kill());
  xvfb = { proc, display };
  return { DISPLAY: display };
}
