import { and, asc, desc, eq, gt, inArray, isNull, like, lte, notInArray, or, sql } from "drizzle-orm";
import { schema, type AnyDatabase } from "@qe/db";
import { ENV_LABEL, MAX_MESSAGE_LENGTH, escapeHtml, type Notifier, type OpsEnv } from "./notifier";

/**
 * Alertas da operação (ADR-0024). Quem encontra o problema chama `raiseAlert`, que só grava; o
 * `dispatchAlerts` (job `ops.notify` no worker) envia o que está pendente. Se o envio falhar, o alerta
 * continua pendente e vai na rodada seguinte: nada se perde com o Telegram fora do ar.
 *
 * Um problema = uma chave. Dois tipos:
 * - Evento (`raiseAlert`): o mesmo problema de novo soma ocorrências sem avisar outra vez; o reaviso
 *   sai quando o último aviso tem `ALERT_COOLDOWN_MS` ou mais e o problema aconteceu depois dele.
 * - Estado (`syncStateAlerts`, no `sweeper.reconcile`): aberto enquanto a condição existe, avisado uma
 *   vez e resolvido quando ela acaba. Se voltar, reabre e avisa de novo.
 */

export type AlertLevel = "warn" | "error";

/** Espera mínima entre dois avisos do mesmo problema. */
export const ALERT_COOLDOWN_MS = 24 * 3_600_000;

/** Alertas por rodada de envio; o resto fica para a próxima. */
export const DISPATCH_LIMIT = 50;

const TIMEZONE = "America/Sao_Paulo";

export interface AlertInput {
  /** Identidade do problema, sem espaços (ex.: `job_failed__publish__publish.destination__tiradentes`). */
  key: string;
  level: AlertLevel;
  /** Uma linha: o que aconteceu. */
  title: string;
  /** Detalhe: motivo, comando para resolver. */
  body?: string;
  /** Slug do destino, quando o problema é de um destino. */
  destination?: string;
  data?: Record<string, unknown>;
  now?: Date;
}

/** Chave de alerta a partir das partes (separador `__`, como os ids de job). */
export function alertKey(...parts: (string | number | null | undefined)[]): string {
  return parts.map((p) => String(p ?? "-").replace(/[\s:]+/g, "_")).join("__");
}

/** Grava o alerta (ou soma uma ocorrência ao mesmo problema). Não envia nada. */
export async function raiseAlert(db: AnyDatabase, input: AlertInput): Promise<{ id: number; occurrences: number }> {
  if (!input.key || /\s/.test(input.key)) throw new Error(`chave de alerta inválida: "${input.key}"`);
  const now = input.now ?? new Date();
  const a = schema.opsAlert;
  const d = schema.destination;
  const destinationId = input.destination ? sql`(SELECT ${d.id} FROM ${d} WHERE ${d.slug} = ${input.destination})` : null;
  const [row] = await db
    .insert(a)
    .values({
      key: input.key,
      level: input.level,
      title: input.title,
      body: input.body ?? null,
      data: input.data ?? null,
      destinationId: destinationId as unknown as string | null,
      firstSeenAt: now,
      lastSeenAt: now,
    })
    .onConflictDoUpdate({
      target: a.key,
      set: {
        level: sql`excluded.level`,
        title: sql`excluded.title`,
        body: sql`excluded.body`,
        data: sql`excluded.data`,
        destinationId: sql`coalesce(excluded.destination_id, ${a.destinationId})`,
        occurrences: sql`${a.occurrences} + 1`,
        // Data como texto: numa expressão SQL crua, o postgres.js não converte `Date` sozinho.
        lastSeenAt: sql`greatest(${a.lastSeenAt}, ${now.toISOString()}::timestamptz)`,
      },
    })
    .returning({ id: a.id, occurrences: a.occurrences });
  return row!;
}

export interface AlertRow {
  id: number;
  level: AlertLevel;
  title: string;
  body: string | null;
  destination: string | null;
  occurrences: number;
  notifiedOccurrences: number;
  firstSeenAt: Date;
  notifiedAt: Date | null;
}

export interface StateSync {
  /** Alertas abertos agora (novos ou reabertos): vão no próximo envio. */
  opened: string[];
  /** Condição que acabou: o alerta não é mais enviado. */
  resolved: string[];
}

/**
 * Alertas de estado: grava a foto atual das condições de cada checagem. `checks` são os prefixos de
 * chave avaliados nesta rodada (a checagem que falhou fica de fora, para não resolver o que ela não
 * olhou). Cada alerta precisa começar por um desses prefixos.
 *
 * - Chave nova, ou resolvida antes: abre (sem aviso feito, uma ocorrência).
 * - Chave já aberta: só atualiza o texto, sem novo aviso (a condição é a mesma; o número pode mudar).
 * - Chave aberta de um prefixo avaliado que não veio agora: resolvida.
 */
export async function syncStateAlerts(db: AnyDatabase, { alerts, checks, now = new Date() }: { alerts: AlertInput[]; checks: string[]; now?: Date }): Promise<StateSync> {
  const prefix = (key: string) => checks.find((c) => key.startsWith(`${c}__`));
  for (const x of alerts) {
    if (!x.key || /\s/.test(x.key)) throw new Error(`chave de alerta inválida: "${x.key}"`);
    if (!prefix(x.key)) throw new Error(`alerta ${x.key} fora das checagens da rodada (${checks.join(", ")})`);
  }
  const a = schema.opsAlert;
  const d = schema.destination;
  const at = sql`${now.toISOString()}::timestamptz`;
  /** Valor guardado se o alerta está aberto; o novo se ele estava resolvido (reabre do zero). */
  const reopen = (column: string, value: unknown) => sql`CASE WHEN ${a.resolvedAt} IS NULL THEN ${sql.raw(`ops_alert.${column}`)} ELSE ${value} END`;
  const opened: string[] = [];
  for (const x of alerts) {
    const [row] = await db
      .insert(a)
      .values({
        key: x.key,
        level: x.level,
        title: x.title,
        body: x.body ?? null,
        data: x.data ?? null,
        destinationId: (x.destination ? sql`(SELECT ${d.id} FROM ${d} WHERE ${d.slug} = ${x.destination})` : null) as unknown as string | null,
        firstSeenAt: now,
        lastSeenAt: now,
      })
      .onConflictDoUpdate({
        target: a.key,
        set: {
          level: sql`excluded.level`,
          title: sql`excluded.title`,
          body: sql`excluded.body`,
          data: sql`excluded.data`,
          destinationId: sql`coalesce(excluded.destination_id, ${a.destinationId})`,
          occurrences: reopen("occurrences", sql`1`),
          firstSeenAt: reopen("first_seen_at", at),
          lastSeenAt: reopen("last_seen_at", at),
          notifiedAt: reopen("notified_at", sql`NULL::timestamptz`),
          notifiedOccurrences: reopen("notified_occurrences", sql`0`),
          failedAttempts: reopen("failed_attempts", sql`0`),
          lastError: reopen("last_error", sql`NULL::text`),
          resolvedAt: sql`NULL::timestamptz`,
        },
      })
      .returning({ key: a.key, notifiedAt: a.notifiedAt, firstSeenAt: a.firstSeenAt });
    if (row && !row.notifiedAt && row.firstSeenAt.getTime() === now.getTime()) opened.push(row.key);
  }
  const current = alerts.map((x) => x.key);
  const resolved = checks.length
    ? await db
        .update(a)
        .set({ resolvedAt: now })
        .where(
          and(
            isNull(a.resolvedAt),
            or(...checks.map((c) => like(a.key, `${c.replace(/[\\%_]/g, "\\$&")}\\_\\_%`))),
            current.length ? notInArray(a.key, current) : undefined,
          ),
        )
        .returning({ key: a.key })
    : [];
  return { opened, resolved: resolved.map((r) => r.key) };
}

/** Alertas a enviar: nunca avisados, ou que aconteceram de novo depois de um aviso com 24 h ou mais. Erros primeiro. */
export async function dueAlerts(db: AnyDatabase, { now = new Date(), cooldownMs = ALERT_COOLDOWN_MS, limit = DISPATCH_LIMIT } = {}): Promise<AlertRow[]> {
  const a = schema.opsAlert;
  const rows = await db
    .select({
      id: a.id,
      level: a.level,
      title: a.title,
      body: a.body,
      destination: schema.destination.slug,
      occurrences: a.occurrences,
      notifiedOccurrences: a.notifiedOccurrences,
      firstSeenAt: a.firstSeenAt,
      notifiedAt: a.notifiedAt,
    })
    .from(a)
    .leftJoin(schema.destination, eq(schema.destination.id, a.destinationId))
    .where(and(isNull(a.resolvedAt), or(isNull(a.notifiedAt), and(gt(a.lastSeenAt, a.notifiedAt), lte(a.notifiedAt, new Date(now.getTime() - cooldownMs))))))
    .orderBy(desc(sql`${a.level} = 'error'`), asc(a.firstSeenAt), asc(a.id))
    .limit(limit);
  return rows.map((r) => ({ ...r, level: r.level as AlertLevel }));
}

const when = new Intl.DateTimeFormat("pt-BR", { timeZone: TIMEZONE, day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
/** Data e hora de Brasília, como nas mensagens (`22/12, 14:05`). */
export const formatWhen = (d: Date) => when.format(d);
const ICON: Record<AlertLevel, string> = { error: "🔴", warn: "🟠" };
/** Teto de um alerta na mensagem: um alerta sozinho sempre cabe numa mensagem. */
const BLOCK_MAX = 3000;

function clip(html: string, max: number): string {
  if (html.length <= max) return html;
  // Corta sem deixar uma entidade (`&amp;`) pela metade.
  return `${html.slice(0, max).replace(/&[a-z]{0,4}$/, "")}…`;
}

const times = (n: number) => `${n} ${n === 1 ? "vez" : "vezes"}`;

/** Um alerta em HTML do Telegram: título, destino e detalhe, e as repetições. */
export function formatAlert(r: AlertRow): string {
  const lines = [`${ICON[r.level]} <b>${clip(escapeHtml(r.title), 300)}</b>`];
  const detail = [r.destination, r.body].filter(Boolean).map((s) => escapeHtml(s!)).join(" · ");
  if (detail) lines.push(detail);
  if (r.notifiedAt) lines.push(`<i>De novo: ${times(r.occurrences - r.notifiedOccurrences)} desde o aviso de ${when.format(r.notifiedAt)}</i>`);
  else if (r.occurrences > 1) lines.push(`<i>${times(r.occurrences)} desde ${when.format(r.firstSeenAt)}</i>`);
  return clip(lines.join("\n"), BLOCK_MAX);
}

export interface AlertMessage {
  html: string;
  alerts: AlertRow[];
}

/** Junta os alertas em mensagens abaixo do limite do Telegram, cada uma aberta pelo ambiente. */
export function buildMessages(rows: AlertRow[], env: OpsEnv): AlertMessage[] {
  const head = (n: number) => `<b>[${ENV_LABEL[env]}]</b>${n > 1 ? ` ${n} alertas` : ""}`;
  const budget = MAX_MESSAGE_LENGTH - 100;
  const groups: { blocks: string[]; alerts: AlertRow[] }[] = [];
  let size = 0;
  for (const r of rows) {
    const block = formatAlert(r);
    const last = groups.at(-1);
    if (last && size + block.length + 2 <= budget) {
      last.blocks.push(block);
      last.alerts.push(r);
      size += block.length + 2;
    } else {
      groups.push({ blocks: [block], alerts: [r] });
      size = block.length;
    }
  }
  return groups.map((g) => ({ html: `${head(g.alerts.length)}\n\n${g.blocks.join("\n\n")}`, alerts: g.alerts }));
}

export interface DispatchInput {
  notifier: Notifier;
  env: OpsEnv;
  now?: Date;
  cooldownMs?: number;
  limit?: number;
}

export interface DispatchReport {
  /** Alertas pendentes nesta rodada (até o limite). */
  due: number;
  sent: number;
  messages: number;
  /** Ficaram para a próxima rodada (envio falhou). */
  pending: number;
  error?: string;
}

/**
 * Envia os alertas pendentes. Um só envio por vez (no worker, a fila `ops` tem concorrência global 1).
 * O alerta é marcado depois do envio: se a marcação falhar, ele sai de novo (melhor duas vezes do que
 * nenhuma). Envio que falha para a rodada: o Telegram fora do ar ou pedindo para esperar não melhora
 * na mensagem seguinte.
 */
export async function dispatchAlerts(db: AnyDatabase, input: DispatchInput): Promise<DispatchReport> {
  const now = input.now ?? new Date();
  const rows = await dueAlerts(db, { now, cooldownMs: input.cooldownMs, limit: input.limit });
  const report: DispatchReport = { due: rows.length, sent: 0, messages: 0, pending: 0 };
  const a = schema.opsAlert;
  const messages = buildMessages(rows, input.env);
  for (const [i, m] of messages.entries()) {
    try {
      await input.notifier.send(m.html);
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      const left = messages.slice(i).flatMap((x) => x.alerts.map((r) => r.id));
      await db
        .update(a)
        .set({ failedAttempts: sql`${a.failedAttempts} + 1`, lastError: error })
        .where(inArray(a.id, left));
      return { ...report, pending: left.length, error };
    }
    for (const r of m.alerts)
      await db.update(a).set({ notifiedAt: now, notifiedOccurrences: r.occurrences, failedAttempts: 0, lastError: null }).where(eq(a.id, r.id));
    report.sent += m.alerts.length;
    report.messages += 1;
  }
  return report;
}

/** Mensagem do `pnpm qe ops:alert-test`: confere o bot e o grupo sem passar pelo banco. */
export function testMessage(env: OpsEnv, now = new Date()): string {
  return `<b>[${ENV_LABEL[env]}]</b> Teste de alerta: o envio está funcionando (${when.format(now)}).`;
}
