/**
 * Teste das fontes (F1, passo 1 — docs/arquitetura.md §6.3).
 *
 *   pnpm --filter @qe/source-pilot pilot <step> [destination]
 *
 * Etapas: area | cadastur | overture | airbnb | booking | sites | match | report | all
 * Saída em tools/source-pilot/.data/<destination>/ (fora do git). O relatório vai para docs/research/.
 * DETAIL_LIMIT=n detalha só n anúncios/hotéis (teste rápido).
 */
import { collectAirbnb } from "./airbnb";
import { destinationArea } from "./area";
import { collectBooking } from "./booking";
import { collectCadastur } from "./cadastur";
import { collectOverture } from "./overture";
import { collectSites } from "./sites";
import { matchSources } from "./match";
import { writeReport } from "./report";

const [step = "", destination = "tiradentes"] = process.argv.slice(2);
const detailLimit = process.env.DETAIL_LIMIT ? Number(process.env.DETAIL_LIMIT) : undefined;

const steps: Record<string, () => Promise<unknown>> = {
  area: () => destinationArea(destination),
  cadastur: () => collectCadastur(destination),
  overture: () => collectOverture(destination),
  airbnb: () => collectAirbnb(destination, { detailLimit }),
  booking: () => collectBooking(destination, { detailLimit }),
  sites: () => collectSites(destination),
  match: async () => {
    const m = matchSources(destination);
    return { records: m.candidates, meter: { links: m.links.length, proposals: m.proposals.length } };
  },
  report: async () => console.log(`  ${writeReport(destination)}`),
};

async function main() {
  const list = step === "all" ? Object.keys(steps) : [step];
  for (const name of list) {
    const run = steps[name];
    if (!run) {
      console.error(`Unknown step "${name}". Options: ${Object.keys(steps).join(" | ")} | all`);
      process.exit(1);
    }
    const t0 = Date.now();
    const out = (await run()) as { records?: unknown[]; meter?: unknown } | undefined;
    console.log(
      `✓ ${name} (${((Date.now() - t0) / 1000).toFixed(1)} s)` +
        (out?.records ? ` · ${out.records.length} records` : "") +
        (out?.meter ? ` · ${JSON.stringify(out.meter)}` : ""),
    );
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
