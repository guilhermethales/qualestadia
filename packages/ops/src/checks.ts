import { createHash } from "node:crypto";
import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, lt, max } from "drizzle-orm";
import { schema, type AnyDatabase } from "@qe/db";
import { LINK_MAX_AGE_DAYS } from "@qe/domain";
import { alertKey, formatWhen, type AlertInput } from "./alerts";

/**
 * Checagens de estado do `sweeper.reconcile` (ADR-0024): problemas que não são falha de job, porque
 * o job terminou "com sucesso" (lote retido, link que não consegue ser relido, publicação parada).
 * Só leem o banco: o `pnpm qe ops:check` roda as mesmas, sem gravar nada. Cada checagem devolve a
 * lista completa de condições abertas agora; o que sumiu da lista é resolvido (`syncStateAlerts`).
 *
 * A checagem da fila parada precisa do Redis e fica no worker (`queue_stuck`).
 */

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Revalidação que o site não confirmou depois de tentar: avisa com 1 h (o ISR leva a versão em até 24 h). */
export const REVALIDATION_STUCK_MS = HOUR;
/** Link sem verificação bem-sucedida há mais disto: avisa antes de ele sair do site (`LINK_MAX_AGE_DAYS`, ADR-0017). */
export const LINK_WARN_DAYS = 10;
/** `job_event` de nível `error` olhados para trás. Passado isso, o alerta é resolvido (já foi avisado). */
export const JOB_ERROR_LOOKBACK_MS = 7 * DAY;
/** Lotes olhados para achar o mais recente de cada fonte. */
const RUN_LOOKBACK_MS = 400 * DAY;

/** Revisão do `ota.verify` (`@qe/sources`, `VERIFY_REVISION_PREFIX`): o lote dele não substitui o da descoberta. */
const VERIFY_PREFIX = "verify:";

export const STATE_CHECKS = ["import_held", "job_error", "revalidation", "publish_held", "below_minimum", "links_expiring", "links_expired"] as const;
export type StateCheck = (typeof STATE_CHECKS)[number];

export interface StateReport {
  alerts: AlertInput[];
  /** Prefixos avaliados com sucesso (os alertas abertos deles que não vieram agora são resolvidos). */
  checked: string[];
  failed: { check: string; error: string }[];
}

type Check = (db: AnyDatabase, now: Date) => Promise<AlertInput[]>;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const short = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 8);

/**
 * Lote retido pelos portões (§4.7) que ainda é o mais recente da fonte no destino. Um lote retido que
 * já foi seguido por outro promovido não importa mais. Descoberta e `ota.verify` contam à parte.
 */
const importHeld: Check = async (db, now) => {
  const r = schema.importRun;
  const rows = await db
    .select({ id: r.id, status: r.status, revision: r.sourceRevision, error: r.error, startedAt: r.startedAt, source: schema.source.key, destination: schema.destination.slug })
    .from(r)
    .innerJoin(schema.source, eq(schema.source.id, r.sourceId))
    .innerJoin(schema.destination, eq(schema.destination.id, r.destinationId))
    .where(and(inArray(r.status, ["held", "promoted", "completed"]), gt(r.startedAt, new Date(now.getTime() - RUN_LOOKBACK_MS))))
    .orderBy(desc(r.startedAt));
  const latest = new Map<string, (typeof rows)[number]>();
  for (const x of rows) {
    const group = `${x.source}|${x.destination}|${x.revision.startsWith(VERIFY_PREFIX)}`;
    if (!latest.has(group)) latest.set(group, x);
  }
  return [...latest.values()]
    .filter((x) => x.status === "held")
    .map((x) => ({
      key: alertKey("import_held", x.id),
      level: "warn",
      title: `Lote retido: ${x.source}${x.revision.startsWith(VERIFY_PREFIX) ? " (ota.verify)" : ""}`,
      body: `${x.error ?? "sem motivo registrado"} · desde ${formatWhen(x.startedAt)}. Depois de conferir: pnpm qe import:promote ${x.id}`,
      destination: x.destination,
      data: { runId: x.id, source: x.source, revision: x.revision },
    }));
};

/** Erro registrado por um job que terminou (ex.: anúncios fora do ar demais no `ota.verify`, suspeita de bloqueio). */
const jobError: Check = async (db, now) => {
  const e = schema.jobEvent;
  const rows = await db
    .select({ id: e.id, job: e.job, message: e.message, data: e.data, createdAt: e.createdAt })
    .from(e)
    .where(and(eq(e.level, "error"), gt(e.createdAt, new Date(now.getTime() - JOB_ERROR_LOOKBACK_MS))))
    .orderBy(asc(e.id));
  return rows.map((x) => {
    const destination = (x.data as { destination?: unknown } | null)?.destination;
    return {
      key: alertKey("job_error", x.id),
      level: "error",
      title: `${x.job}: ${x.message}`,
      body: `registrado em ${formatWhen(x.createdAt)} (job_event ${x.id})`,
      ...(typeof destination === "string" ? { destination } : {}),
      data: { jobEventId: x.id, job: x.job },
    };
  });
};

/**
 * Revalidação que o worker tentou e o site não confirmou. Sem `REVALIDATE_URL`, ninguém tenta
 * (`attempts = 0`) e não há alerta: a versão chega ao site pelo teto de 24 h do ISR.
 */
const revalidation: Check = async (db, now) => {
  const pr = schema.pendingRevalidation;
  const p = schema.publication;
  const rows = await db
    .select({ destination: schema.destination.slug, publicationId: p.id, createdAt: p.createdAt, attempts: pr.attempts, lastAttemptAt: pr.lastAttemptAt })
    .from(pr)
    .innerJoin(p, eq(p.id, pr.publicationId))
    .innerJoin(schema.destination, eq(schema.destination.id, p.destinationId))
    .where(and(isNull(pr.confirmedAt), gt(pr.attempts, 0), lt(p.createdAt, new Date(now.getTime() - REVALIDATION_STUCK_MS))))
    .orderBy(asc(p.id));
  const byDest = new Map<string, typeof rows>();
  for (const x of rows) byDest.set(x.destination, [...(byDest.get(x.destination) ?? []), x]);
  return [...byDest.entries()].map(([destination, xs]) => {
    const attempts = Math.max(...xs.map((x) => x.attempts));
    return {
      key: alertKey("revalidation", destination),
      level: "warn",
      title: "O site não confirmou a revalidação",
      body: `${plural(xs.length, "versão", "versões")} desde ${formatWhen(xs[0]!.createdAt)}, ${plural(attempts, "tentativa", "tentativas")}. A versão chega ao site em até 24 h pelo ISR. Confira REVALIDATE_URL e REVALIDATE_SECRET no worker e no site; reenviar: pnpm qe publish:revalidate`,
      destination,
      data: { publications: xs.map((x) => x.publicationId), attempts },
    };
  });
};

/** Versão no ar que não é a mais nova (`publish:undo`): a publicação automática fica parada até um `--force`. */
const publishHeld: Check = async (db) => {
  const d = schema.destination;
  const rows = await db
    .select({ destination: d.slug, current: d.currentPublicationId, latest: max(schema.publication.id) })
    .from(d)
    .innerJoin(schema.publication, eq(schema.publication.destinationId, d.id))
    .where(isNotNull(d.currentPublicationId))
    .groupBy(d.id, d.slug, d.currentPublicationId);
  return rows
    .filter((x) => x.latest !== null && x.current !== x.latest)
    .map((x) => ({
      key: alertKey("publish_held", x.destination, x.current),
      level: "warn",
      title: "Publicação automática parada depois de um desfazer",
      body: `versão ${x.current} no ar; a mais nova é a ${x.latest}. O site não recebe mudanças até alguém publicar. Depois de corrigir os dados: pnpm qe publish ${x.destination} --force`,
      destination: x.destination,
      data: { current: x.current, latest: x.latest },
    }));
};

/**
 * Seleções, facetas, pontos-âncora e regiões abaixo do mínimo na versão no ar (portão por lista,
 * §4.7): ficam fora do sitemap e com `noindex`. Um alerta por conjunto de listas: lista nova abaixo
 * do mínimo abre outro; só a contagem mudar, não.
 */
const belowMinimum: Check = async (db) => {
  const d = schema.destination;
  const rows = await db
    .select({ destination: d.slug, counts: schema.publication.counts })
    .from(d)
    .innerJoin(schema.publication, eq(schema.publication.id, d.currentPublicationId))
    .orderBy(d.slug);
  return rows.flatMap((x) => {
    const lists = ((x.counts as { belowMinimum?: { list: string; count: number; min: number }[] } | null)?.belowMinimum ?? []).slice().sort((a, b) => a.list.localeCompare(b.list));
    if (!lists.length) return [];
    return [
      {
        key: alertKey("below_minimum", x.destination, short(lists.map((l) => l.list).join(","))),
        level: "warn" as const,
        title: `${plural(lists.length, "lista abaixo do mínimo", "listas abaixo do mínimo")} na versão no ar`,
        body: `${lists.map((l) => `${l.list} (${l.count} de ${l.min})`).join(", ")}. Ficam fora do sitemap e com noindex.`,
        destination: x.destination,
        data: { lists },
      },
    ];
  });
};

/**
 * Links do Booking e do Airbnb que o `ota.verify` não consegue reler (bloqueio, layout novo). Falha de
 * leitura não muda nada, de propósito, então o job termina bem e o link só envelhece: aos 14 dias sem
 * verificação bem-sucedida, sai do site. Avisa aos 10 (`links_expiring`) e de novo quando sai
 * (`links_expired`). Só hospedagens que o `ota.verify` relê (rascunho ou publicada).
 */
async function staleLinks(db: AnyDatabase, now: Date) {
  const l = schema.bookingLink;
  const rows = await db
    .select({ destination: schema.destination.slug, channel: l.channel, verifiedAt: l.verifiedAt })
    .from(l)
    .innerJoin(schema.property, eq(schema.property.id, l.propertyId))
    .innerJoin(schema.destination, eq(schema.destination.id, schema.property.destinationId))
    .where(
      and(
        eq(l.status, "ok"),
        inArray(l.channel, ["booking", "airbnb"]),
        inArray(schema.property.status, ["draft", "published"]),
        lt(l.verifiedAt, new Date(now.getTime() - LINK_WARN_DAYS * DAY)),
      ),
    )
    .orderBy(schema.destination.slug, l.channel, asc(l.verifiedAt));
  const limit = now.getTime() - LINK_MAX_AGE_DAYS * DAY;
  const groups = new Map<string, { destination: string; channel: string; expired: boolean; links: number; oldest: Date }>();
  for (const x of rows) {
    const expired = x.verifiedAt!.getTime() < limit;
    const k = `${x.destination}|${x.channel}|${expired}`;
    const g = groups.get(k);
    if (g) g.links += 1;
    else groups.set(k, { destination: x.destination, channel: x.channel, expired, links: 1, oldest: x.verifiedAt! });
  }
  return [...groups.values()];
}

const CHANNEL: Record<string, string> = { booking: "Booking", airbnb: "Airbnb" };

const linksExpiring: Check = async (db, now) =>
  (await staleLinks(db, now))
    .filter((x) => !x.expired)
    .map((x) => ({
      key: alertKey("links_expiring", x.destination, x.channel),
      level: "warn",
      title: `${plural(x.links, "link", "links")} do ${CHANNEL[x.channel] ?? x.channel} sem verificação há mais de ${LINK_WARN_DAYS} dias`,
      body: `o mais antigo foi verificado em ${formatWhen(x.oldest)}. Aos ${LINK_MAX_AGE_DAYS} dias, o link sai do site. Confira o log do ota.verify (bloqueio, página mudou).`,
      destination: x.destination,
      data: { channel: x.channel, links: x.links },
    }));

const linksExpired: Check = async (db, now) =>
  (await staleLinks(db, now))
    .filter((x) => x.expired)
    .map((x) => ({
      key: alertKey("links_expired", x.destination, x.channel),
      level: "error",
      title: `${plural(x.links, "link", "links")} do ${CHANNEL[x.channel] ?? x.channel} fora do site: sem verificação há mais de ${LINK_MAX_AGE_DAYS} dias`,
      body: `o mais antigo foi verificado em ${formatWhen(x.oldest)}. A hospedagem fica sem o botão de reserva até o ota.verify conseguir reler o anúncio.`,
      destination: x.destination,
      data: { channel: x.channel, links: x.links },
    }));

const CHECKS: Record<StateCheck, Check> = {
  import_held: importHeld,
  job_error: jobError,
  revalidation,
  publish_held: publishHeld,
  below_minimum: belowMinimum,
  links_expiring: linksExpiring,
  links_expired: linksExpired,
};

/**
 * Checagens que só fazem sentido onde o worker coleta: sem `ota.verify` (staging com `QE_COLLECT=off`,
 * que recebe a cópia semanal da produção), o link envelhece entre uma cópia e outra sem nada a fazer.
 */
export const COLLECTION_CHECKS: StateCheck[] = ["links_expiring", "links_expired"];

/**
 * Roda todas as checagens; a que falhar não derruba as outras (e não resolve os alertas dela).
 * `skip`: checagens que não se aplicam no ambiente; contam como conferidas e sem nada aberto, para
 * resolver o que tiver ficado aberto delas.
 */
export async function runStateChecks(db: AnyDatabase, { now = new Date(), skip = [] }: { now?: Date; skip?: readonly StateCheck[] } = {}): Promise<StateReport> {
  const report: StateReport = { alerts: [], checked: [], failed: [] };
  for (const name of STATE_CHECKS) {
    if (skip.includes(name)) {
      report.checked.push(name);
      continue;
    }
    try {
      report.alerts.push(...(await CHECKS[name](db, now)));
      report.checked.push(name);
    } catch (e) {
      report.failed.push({ check: name, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return report;
}
