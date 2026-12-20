import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { REPO_ROOT, readOutput } from "./common";
import type { MatchOutput } from "./match";
import type { SourceKey, SourceOutput } from "./types";

/**
 * Relatório do piloto em docs/research/ (documentação: em português).
 * A seção "## Conclusões" é escrita à mão e preservada quando o relatório é gerado de novo.
 */

const SOURCE_LABEL: Record<SourceKey, string> = {
  booking: "Booking",
  airbnb: "Airbnb",
  cadastur: "Cadastur",
  overture: "Overture",
  site: "Site oficial",
};

const FAILURE_LABEL: Record<string, string> = {
  no_channel: "sem anúncio verificado no Booking/Airbnb",
  location_conflict: "conflito de localização (mesmo nome a mais de 150 m do pino)",
  location_unknown: "sem coordenada",
  pending_proposal: "junção pendente (proposta)",
  few_photos: "menos de 3 fotos",
  parking_unknown: "estacionamento desconhecido",
};

const LOCATION_LABEL: Record<string, string> = {
  listing: "pino do Booking (`listing`): mede tempo a pé",
  approx: "só Airbnb (`approx`): região, tempo a pé \"a confirmar\"",
  conflict: "conflito: retida, Google Places desempata",
  unknown: "sem coordenada",
};

const pct = (n: number, d: number) => (d ? `${Math.round((100 * n) / d)}%` : "—");
const fmt = (n: number) => n.toLocaleString("pt-BR");

function count<T>(items: T[], key: (t: T) => string | undefined): [string, number][] {
  const m = new Map<string, number>();
  for (const it of items) {
    const k = key(it);
    if (k) m.set(k, (m.get(k) ?? 0) + 1);
  }
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
}

export function writeReport(destination: string): string {
  const out = (s: SourceKey) => readOutput<SourceOutput>(destination, `${s}.json`);
  const sources = (["booking", "airbnb", "cadastur", "overture", "site"] as const).map((s) => [s, out(s)] as const);
  const match = readOutput<MatchOutput>(destination, "match.json");
  if (!match) throw new Error("Run the match step first");
  const area = readOutput<{ municipalities: { name: string; uf: string }[] }>(destination, "area.json");
  const cityName = area?.municipalities.map((m) => `${m.name}/${m.uf}`).join(", ") ?? destination;

  const L: string[] = [];
  L.push(`# Piloto de fontes — ${cityName}`);
  L.push("");
  L.push(
    `Gerado em ${new Date().toISOString().slice(0, 10)} por \`pnpm --filter @qe/source-pilot pilot report ${destination}\`. ` +
      "Passo 1 da F1 (`docs/arquitetura.md §6.3`): as cinco fontes do ADR-0016 rodadas para a cidade, sem banco. " +
      "Os dados brutos ficam em `tools/source-pilot/.data/` (fora do git).",
  );
  L.push("");

  // 1. Por fonte
  L.push("## 1. O que cada fonte trouxe e quanto custou");
  L.push("");
  L.push("| Fonte | Revisão | Registros | No município | Requisições | Falhas | Bloqueios | Erros de leitura | MB | Minutos |");
  L.push("|---|---|---:|---:|---:|---:|---:|---:|---:|---:|");
  for (const [s, o] of sources) {
    if (!o) {
      L.push(`| ${SOURCE_LABEL[s]} | — | não rodou | | | | | | | |`);
      continue;
    }
    const inside = o.records.filter((r) => r.inMunicipality !== false).length;
    const m = o.meter;
    L.push(
      `| ${SOURCE_LABEL[s]} | ${o.revision ?? o.collectedAt.slice(0, 10)} | ${fmt(o.records.length)} | ${fmt(inside)} | ${fmt(m.requests)} | ${fmt(m.failures)} (${Math.round(m.failureRate * 100)}%) | ${fmt(m.blocks)} | ${fmt(m.parseFailures ?? 0)} | ${m.megabytes} | ${m.minutes} |`,
    );
  }
  L.push("");
  for (const [s, o] of sources) for (const n of o?.notes ?? []) L.push(`- **${SOURCE_LABEL[s]}:** ${n}`);
  L.push("");

  // 2. Universo
  const C = match.candidates;
  const withChannel = C.filter((c) => c.hasChannel);
  const withListing = C.filter((c) => c.hasListing);
  const maxAge = match.rules.LINK_MAX_AGE_DAYS;
  const passing = C.filter((c) => c.gate.passes);
  L.push("## 2. Universo de hospedagens depois do casamento");
  L.push("");
  L.push(`- **${fmt(C.length)} candidatas** depois de juntar as fontes (${fmt(match.links.length)} junções automáticas; ${fmt(match.proposals.length)} pares ficariam como proposta).`);
  L.push(`- ${fmt(withListing.length)} com anúncio descoberto no Booking ou no Airbnb (busca, página temática ou rodada anterior).`);
  L.push(
    `- **${fmt(withChannel.length)} com anúncio verificado** (página do anúncio lida até ${maxAge} dias antes de ${match.asOf}). ` +
      `É o denominador da meta da F2 (§6.4): 60% = **${fmt(Math.ceil(withChannel.length * 0.6))} fichas**.`,
  );
  L.push(
    `- ${fmt(match.airbnbRoomGroups)} grupos de anúncios por quarto do mesmo anfitrião, com o mesmo nome de hospedagem e a até ${fmt(match.rules.ROOM_GROUP_MAX_M ?? 0)} m, viraram uma hospedagem só no Airbnb` +
      `; ${fmt(match.airbnbRoomsApart)} anúncios de quarto de anfitriões com vários quartos ficaram separados (sem nome em comum ou longe demais)` +
      `; ${fmt(match.airbnbRoomGroupsTooWide ?? 0)} grupos com nome em comum passavam de ${fmt(match.rules.ROOM_GROUP_MAX_M ?? 0)} m entre os anúncios mais distantes e ficaram como proposta.`,
  );
  L.push("");
  L.push("| Combinação de fontes | Candidatas |");
  L.push("|---|---:|");
  for (const [k, n] of count(C, (c) => c.sources.map((s) => SOURCE_LABEL[s]).join(" + ")).slice(0, 15)) L.push(`| ${k} | ${fmt(n)} |`);
  L.push("");
  const cad = C.filter((c) => c.sources.includes("cadastur"));
  L.push(
    `Do Cadastur: ${fmt(cad.length)} registros; ${fmt(cad.filter((c) => c.hasChannel).length)} (${pct(cad.filter((c) => c.hasChannel).length, cad.length)}) casaram com um anúncio do Booking ou do Airbnb.`,
  );
  L.push("");
  L.push("Regras de junção usadas:");
  L.push("");
  L.push("| Regra | Junções |");
  L.push("|---|---:|");
  for (const [k, n] of count(match.links, (l) => l.rule)) L.push(`| \`${k}\` | ${fmt(n)} |`);
  L.push("");

  // 3. Portão
  L.push("## 3. Portão de publicação");
  L.push("");
  L.push(
    `Passariam no portão **${fmt(passing.length)} de ${fmt(withChannel.length)}** hospedagens com anúncio verificado (${pct(passing.length, withChannel.length)}), sem nenhuma intervenção humana. ` +
      "Critérios (ADR-0019): localização sem conflito (pino do Booking, ou aproximada para quem só está no Airbnb), " +
      "sem junção pendente (só para quem não tem pino do Booking, ADR-0029), ≥ 1 canal, ≥ 3 fotos e estacionamento conhecido.",
  );
  L.push("");
  L.push("Motivos de quem tem anúncio e não passa (uma hospedagem pode ter mais de um):");
  L.push("");
  L.push("| Motivo | Hospedagens |");
  L.push("|---|---:|");
  for (const [k, n] of count(withChannel.flatMap((c) => c.gate.failures.map((f) => ({ f }))), (x) => x.f))
    L.push(`| ${FAILURE_LABEL[k] ?? k} | ${fmt(n)} (${pct(n, withChannel.length)}) |`);
  L.push("");
  L.push("| Estacionamento (hospedagens com anúncio) | Hospedagens |");
  L.push("|---|---:|");
  for (const [k, n] of count(withChannel, (c) => c.gate.parking)) L.push(`| \`${k}\` | ${fmt(n)} |`);
  L.push("");

  // 4. Localização
  L.push("## 4. Localização");
  L.push("");
  L.push("| Localização (hospedagens com anúncio) | Hospedagens | Passam no portão |");
  L.push("|---|---:|---:|");
  for (const [k, n] of count(withChannel, (c) => c.location))
    L.push(`| ${LOCATION_LABEL[k] ?? k} | ${fmt(n)} | ${fmt(passing.filter((c) => c.location === k).length)} |`);
  L.push("");
  const conflicts = withChannel.filter((c) => c.location === "conflict");
  if (conflicts.length) {
    L.push(`Consultas ao Google Places para desempatar conflitos: **${fmt(conflicts.length)}** por rodada completa (só quando o conflito é novo).`);
    L.push("");
    L.push("| Distância do registro de mesmo nome | Conflitos |");
    L.push("|---|---:|");
    const band = (m: number) => (m <= 300 ? "150–300 m" : m <= 500 ? "300–500 m" : m <= 1000 ? "500 m–1 km" : "> 1 km");
    for (const [k, n] of count(conflicts, (c) => band(c.conflictM ?? 0))) L.push(`| ${k} | ${fmt(n)} |`);
    L.push("");
  }

  // 5. Formato real dos dados
  const bk = out("booking");
  const ab = out("airbnb");
  const site = out("site");
  L.push("## 5. Formato real dos dados (orienta o schema da F1)");
  L.push("");
  if (bk) {
    const d = bk.records.filter((r) => r.photoCount !== undefined);
    L.push(
      `- **Booking:** ${fmt(d.length)} páginas de hotel lidas. Coordenada exata em ${fmt(d.filter((r) => r.location).length)}; ` +
        `mediana de ${median(d.map((r) => r.photoCount ?? 0))} fotos; estacionamento por texto em ${fmt(d.filter((r) => r.parking && r.parking !== "unknown").length)}. ` +
        "Quartos só aparecem com datas na busca (não coletados no piloto).",
    );
  }
  if (ab) {
    const d = ab.records.filter((r) => r.amenities);
    L.push(
      `- **Airbnb:** ${fmt(d.length)} anúncios lidos. ${fmt(d.filter((r) => r.isRoomListing).length)} são de quarto (não da hospedagem inteira); ` +
        `mediana de ${median(d.map((r) => r.photoCount ?? 0))} fotos; estacionamento conhecido em ${fmt(d.filter((r) => r.parking && r.parking !== "unknown").length)}. ` +
        "Comodidades vêm com a lista do que **não** é oferecido, ou seja, há \"não\" explícito.",
    );
    L.push("");
    L.push("  | Tipo de anúncio (Airbnb, no município) | Anúncios |");
    L.push("  |---|---:|");
    for (const [k, n] of count(ab.records.filter((r) => r.inMunicipality), (r) => r.kind).slice(0, 10)) L.push(`  | ${k} | ${fmt(n)} |`);
    L.push("");
  }
  if (site) {
    const x = site.records.map((r) => r.extra as Record<string, unknown>);
    L.push(
      `- **Site oficial:** ${fmt(x.length)} domínios; ${fmt(x.filter((e) => e.ok).length)} respondem; ` +
        `${fmt(x.filter((e) => e.hasLodgingJsonLd).length)} têm JSON-LD de hospedagem; ${fmt(x.filter((e) => (e.bookingLinks as string[]).length).length)} apontam para o Booking; ` +
        `${fmt(x.filter((e) => e.hasWhatsapp).length)} têm WhatsApp.`,
    );
  }
  L.push("- **Cadastur:** sem coordenada; nome fantasia, CNPJ, endereço da Receita, telefone, site, tipo e número de UHs.");
  L.push("- **Overture:** coordenada exata, taxonomia (`hotel`, `bed_and_breakfast`, `inn`…), site e telefone; `operating_status` vazio.");
  L.push("");

  // Conclusões preservadas
  const file = path.join(REPO_ROOT, "docs/research", `piloto-de-fontes-${destination}.md`);
  let conclusions = "## Conclusões\n\n_(a escrever)_\n";
  if (existsSync(file)) {
    const prev = readFileSync(file, "utf8");
    const i = prev.indexOf("## Conclusões");
    if (i >= 0) conclusions = prev.slice(i);
  }
  writeFileSync(file, `${L.join("\n")}\n${conclusions}`);
  return file;
}

function median(xs: number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
}
