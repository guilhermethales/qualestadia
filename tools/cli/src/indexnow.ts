/** `pnpm qe indexnow`: avisa ao IndexNow as páginas que mudaram em cada site com domínio de produção. */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { submitIndexNow, type IndexNowState } from "@qe/publish";
import { INDEXNOW_KEY, siteOrigin, sites } from "@qe/sites";

export async function indexNowCommand(args: string[]) {
  const dryRun = args.includes("--dry-run");
  const at = args.indexOf("--state");
  const file = at >= 0 ? args[at + 1] : undefined;
  if (at >= 0 && !file) throw new Error("uso: pnpm qe indexnow [--state <arquivo>] [--dry-run]");
  const state: IndexNowState = file && existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as IndexNowState) : {};
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" }).format(new Date());

  for (const site of sites) {
    const origin = siteOrigin(site, "production");
    if (!origin) continue;
    try {
      const r = await submitIndexNow({ origin, key: INDEXNOW_KEY, previous: state[origin], today, dryRun });
      if (r.status === "key_missing") {
        // `::warning::` vira aviso na Action; fora dela, é só uma linha.
        console.log(`::warning::${origin}: o arquivo da chave não está no ar (falta promover?); nada enviado`);
        continue;
      }
      console.log(`${origin}: ${r.urls.length} de ${Object.keys(r.state.pages).length} páginas ${dryRun ? "a enviar" : "enviadas"}`);
      if (dryRun) for (const url of r.urls.slice(0, 20)) console.log(`  ${url}`);
      else state[origin] = r.state;
    } catch (e) {
      // Um site com erro não impede o aviso dos outros; o estado dele não avança e vai tudo na próxima.
      console.error(`${origin}: ${(e as Error).message}`);
      process.exitCode = 1;
    }
  }
  if (file && !dryRun) writeFileSync(file, JSON.stringify(state));
}
