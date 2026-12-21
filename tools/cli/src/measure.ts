import { loadDestinationConfig } from "@qe/content";
import { createDb } from "@qe/db";
import { mainAnchor } from "@qe/domain";
import { measureDestination, measurementCoverage, orsRouter } from "@qe/measure";

const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 100)}%` : "—");

/**
 * `pnpm qe measure <destino> [--limit n] [--all] [--dry-run]`: rota a pé com elevação de cada
 * hospedagem com localização exata até cada âncora do destino (ADR-0013). Mede os pares sem medição
 * e os em que a hospedagem ou a âncora se moveu mais de 25 m; `--all` mede tudo de novo (varredura
 * mensal: o OSM muda). `--dry-run` só lista os pares, sem chamar o ORS. Exige DATABASE_URL
 * (qe_worker) e ORS_API_KEY. Depois, `pnpm qe publish <destino>` leva as medições ao site.
 */
export async function measureCommand(args: string[]) {
  const i = args.indexOf("--limit");
  const limit = i >= 0 ? Number(args[i + 1]) : undefined;
  const dryRun = args.includes("--dry-run");
  const refresh = args.includes("--all");
  const [destination] = args.filter((a, j) => !a.startsWith("--") && args[j - 1] !== "--limit");
  if (!destination || (limit !== undefined && !(limit > 0))) throw new Error("uso: pnpm qe measure <destino> [--limit n] [--all] [--dry-run]");
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("measure exige DATABASE_URL (usuário qe_worker).");
  const apiKey = process.env.ORS_API_KEY;
  if (!dryRun && !apiKey) throw new Error("measure exige ORS_API_KEY (chave do openrouteservice; a prévia com --dry-run dispensa).");
  const anchor = mainAnchor(loadDestinationConfig(destination));

  const { db, client } = createDb(url, { max: 2, prepare: true });
  try {
    const router = apiKey && !dryRun ? orsRouter({ apiKey, log: console.log }) : undefined;
    const r = await measureDestination(db, { destination, router, refresh, limit, dryRun, log: console.log });
    const planned = r.planned.new + r.planned.moved + r.planned.refresh;
    console.log(`${destination}: ${r.properties} hospedagens com localização exata × ${r.anchors.length} âncoras (${r.anchors.join(", ") || "nenhuma"})`);
    console.log(`  a medir: ${planned} pares (${r.planned.new} sem medição, ${r.planned.moved} com coordenada mudada, ${r.planned.refresh} da varredura)`);
    if (dryRun) {
      // 40 por minuto no plano gratuito do ORS; cada par é uma chamada.
      if (planned) console.log(`prévia (nada chamado nem gravado): ${planned} chamadas ao ORS, cerca de ${Math.ceil(planned / 40)} min`);
    } else {
      console.log(
        `concluído: ${r.written} medições gravadas, ${r.unchanged} iguais às atuais, ${r.absurd} rotas absurdas, ${r.noRoute} sem rota, ${r.failed} falhas; ${r.routerCalls} chamadas ao ORS`,
      );
      if (r.stopped) console.log(`  ! parou antes do fim: ${r.stopped}. ${r.remaining} pares ficam para a próxima rodada.`);
      if (r.absurd + r.noRoute + r.failed) console.log("  motivos em job_event (job = 'measure.route')");
    }
    if (anchor) {
      const c = await measurementCoverage(db, destination, anchor);
      console.log(`cobertura até ${anchor}: ${c.exactMeasured}/${c.exact} com localização exata (${pct(c.exactMeasured, c.exact)})`);
      console.log(`  publicadas com Booking: ${c.bookingMeasured}/${c.booking} com tempo a pé (${pct(c.bookingMeasured, c.booking)}; meta da F2: 80%)`);
    }
    if (!dryRun && r.written) console.log(`para levar ao site: pnpm qe publish ${destination}`);
  } finally {
    await client.end();
  }
}
