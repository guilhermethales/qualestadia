import { UnrecoverableError, type Job, type JobsOptions } from "bullmq";
import type { PublicationReason } from "@qe/db/schema";
import type { VerifiableSource } from "@qe/ingest";
import { alertKey, formatWhen, type AlertInput } from "@qe/ops";

/**
 * Filas, jobs e agendamentos do worker (docs/arquitetura.md §4.9). Ids customizados usam `__` como
 * separador: o BullMQ não aceita `:`.
 *
 * - Uma fila por fonte coletada (Booking, Airbnb), com tudo que abre páginas dela: descoberta,
 *   `ota.verify`, preços (`price.collect`) e, na do Booking, as fotos (que também abrem o Chrome). Um job por vez: a pausa
 *   entre páginas vale para todo o tráfego da fonte, e o Booking e o Airbnb não esperam um pelo outro.
 * - `measure`: rotas no ORS (limite de 40 chamadas por minuto, controlado pelo roteador).
 * - `describe`: descrição das hospedagens por IA (ADR-0036), pelo OpenRouter ou pela Maritaca.
 * - `reviews`: Google Maps e o resumo por IA (ADR-0033); espera a fila da DataForSEO, por isso separada.
 * - `news`: notícia do dia (ADR-0038).
 * - `publish`: publicação do destino (junta as mudanças de uma janela) e revalidação do site.
 * - `ops`: operação (ADR-0024): envio dos alertas e o `sweeper.reconcile`. Separada para não esperar
 *   atrás de uma coleta.
 *
 * Toda fila tem concorrência global 1 (`setGlobalConcurrency` na subida): no deploy, o contêiner
 * novo sobe antes de o antigo sair, e os dois não rodam dois jobs da mesma fila ao mesmo tempo.
 */
export const QUEUES = {
  sourceBooking: "source-booking",
  sourceAirbnb: "source-airbnb",
  measure: "measure",
  describe: "describe",
  reviews: "reviews",
  news: "news",
  publish: "publish",
  ops: "ops",
} as const;

/**
 * Filas que saíram de uso, esvaziadas na subida (os agendamentos delas não têm mais consumidor): as de
 * antes da fila por fonte e a do Cadastur e do Overture (ADR-0045).
 */
export const LEGACY_QUEUES = ["ota-verify-booking", "ota-verify-airbnb", "datasets"];

export const SOURCE_QUEUE: Record<VerifiableSource, string> = {
  booking_coleta: QUEUES.sourceBooking,
  airbnb_coleta: QUEUES.sourceAirbnb,
};

export const VERIFIABLE_SOURCES = Object.keys(SOURCE_QUEUE) as VerifiableSource[];

export const JOBS = {
  otaDiscover: "ota.discover",
  otaVerify: "ota.verify",
  priceCollect: "price.collect",
  mediaIngest: "media.ingest",
  measureRoute: "measure.route",
  describeProperty: "describe.property",
  reviewsRefresh: "reviews.refresh",
  newsDaily: "news.daily",
  publishDestination: "publish.destination",
  publishRevalidate: "publish.revalidate",
  opsNotify: "ops.notify",
  sweeperReconcile: "sweeper.reconcile",
} as const;

export interface SourceJobData {
  source: VerifiableSource;
  destination: string;
}

export interface DestinationJobData {
  destination: string;
}

export interface MeasureJobData {
  destination: string;
  /** Varredura: mede de novo todos os pares (o OSM muda). */
  refresh?: boolean;
}

export interface DescribeJobData {
  destination: string;
}

export interface NewsJobData {
  destination: string;
  /** Rodada da subida: não publica antes do horário do dia. */
  catchUp?: boolean;
}

/**
 * Motivos de uma publicação pedida pelo worker. `manual` é só da CLI, a única que faz a primeira
 * (ADR-0046); `demo`, só da carga dos dados fictícios.
 */
export const AUTOMATIC_REASONS = ["coleta", "curadoria", "links", "fotos", "medicoes", "precos", "avaliacoes", "descricoes", "rotina"] as const satisfies readonly PublicationReason[];
export type AutomaticReason = (typeof AUTOMATIC_REASONS)[number];

export interface PublishJobData {
  destination: string;
  reason: AutomaticReason;
}

/**
 * Confere o que veio do Redis antes de publicar: o tipo não vale em execução, e um job de outra versão
 * do worker ou posto à mão pode vir sem motivo ou com `manual`. Tentar de novo não muda o job.
 */
export function parsePublishJob(data: unknown): PublishJobData {
  const d = (data ?? {}) as Partial<Record<keyof PublishJobData, unknown>>;
  if (typeof d.destination !== "string" || !d.destination) throw new UnrecoverableError("publish.destination job without destination");
  const reason = AUTOMATIC_REASONS.find((r) => r === d.reason);
  if (!reason) throw new UnrecoverableError(`publish.destination job for ${d.destination} with invalid reason: ${JSON.stringify(d.reason)}`);
  return { destination: d.destination, reason };
}

export const TIMEZONE = "America/Sao_Paulo";

/**
 * `ota.verify` roda todo dia, de madrugada; cada link só é relido quando a checagem dele tem 6 dias
 * ou mais (`VERIFY_DEFAULTS.staleAfterDays`). Booking e Airbnb em horários diferentes.
 */
export const VERIFY_CRON: Record<VerifiableSource, string> = {
  booking_coleta: "0 4 * * *",
  airbnb_coleta: "30 4 * * *",
};

/**
 * `ota.discover` (busca por cidade) é conferido todo dia às 02:00, antes do `ota.verify`, e só roda
 * quando a última descoberta da fonte no destino tem `DISCOVER_EVERY_DAYS` dias ou mais: semanal, no
 * mesmo dia da semana, e uma semana perdida (worker fora) é recuperada no dia seguinte, não a cada
 * deploy. Booking e Airbnb rodam juntos, cada um na sua fila.
 */
export const DISCOVER_CRON = "0 2 * * *";
export const DISCOVER_EVERY_DAYS = 6;

/**
 * `price.collect` (ADR-0027): 3 buscas com datas por dia, por fonte e por ocupação, depois do
 * `ota.verify` e das fotos e antes da publicação de conferência. O Booking abre o Chrome com janela
 * (Xvfb no contêiner). A recuperação na subida não coleta duas vezes no mesmo dia.
 */
export const PRICE_CRON = "0 6 * * *";
export const PRICE_SOURCES: VerifiableSource[] = ["booking_coleta", "airbnb_coleta"];

/** Fotos de quem está abaixo do mínimo (espera 7 dias entre leituras) e de quem ainda não tem o teto (30 dias, até 100 por rodada). */
export const MEDIA_CRON = "0 5 * * *";

/** Medições pendentes (par novo, coordenada mudou), todo dia; varredura completa no dia 1. */
export const MEASURE_CRON = "30 5 * * *";
export const MEASURE_REFRESH_CRON = "0 3 1 * *";

/**
 * Descrições (ADR-0036), todo dia depois das medições e antes da publicação de conferência: escreve
 * só o que mudou (guia, entradas ou modelos). Também roda depois de cada mudança no destino.
 */
export const DESCRIBE_CRON = "0 6 * * *";

/**
 * `reviews.refresh` (ADR-0033) confere todo dia quem está vencido; cada lugar só é relido 15 dias depois
 * da última leitura, então quase todo dia não há nada a pagar.
 */
export const REVIEWS_CRON = "0 7 * * *";

/**
 * `news.daily` (ADR-0038): notícia dia sim, dia não, por destino, antes do IndexNow das 08:00. Também
 * avisa o site (por isso roda todo dia, inclusive nos de folga), para a notícia com data marcada aparecer no dia dela.
 */
export const NEWS_HOUR = 7;
export const NEWS_CRON = `20 ${NEWS_HOUR} * * *`;

/**
 * Publicação de conferência, todo dia depois do `ota.verify`: leva ao site a mudança cujo pedido de
 * publicação se perdeu (fila fora do ar logo depois de gravar no banco, tentativas esgotadas). Sem
 * mudança, não cria versão.
 */
export const PUBLISH_DAILY_CRON = "30 6 * * *";

/** Reenvio das revalidações pendentes (cada uma respeita a própria espera entre tentativas). */
export const REVALIDATE_EVERY_MS = 10 * 60_000;
export const REVALIDATE_SCHEDULER_ID = "revalidate";

/**
 * Envio dos alertas: logo depois de cada alerta novo e, de reserva, a cada minuto (alerta gravado
 * pela CLI, envio que falhou, pedido que se perdeu). Sem alerta pendente, o job só consulta o banco.
 */
export const NOTIFY_EVERY_MS = 60_000;
export const NOTIFY_SCHEDULER_ID = "notify";
export const notifyDedupId = "notify";

/**
 * `sweeper.reconcile` (§4.9): a cada 15 min, disparado por um relógio do próprio processo, não por um
 * agendamento do Redis (se o Redis perder os dados, é ele quem recria os agendamentos). Os dois
 * contêineres de um deploy caem no mesmo job (deduplicação).
 */
export const SWEEP_EVERY_MS = 15 * 60_000;
export const sweeperDedupId = "sweeper";

/** Job rodando, ou pronto e esperando, há mais que isto: fila parada. A descoberta leva ~45 min. */
export const QUEUE_STUCK_MS = 3 * 3_600_000;

/** Pedido de publicação sem atendimento depois da janela da publicação e mais esta folga: perdido. */
export const LOST_PUBLISH_GRACE_MS = 10 * 60_000;

/** Agendamentos que existem desde a subida, com ou sem destino: se sumirem, o Redis perdeu os dados. */
export const GLOBAL_SCHEDULERS = [NOTIFY_SCHEDULER_ID, REVALIDATE_SCHEDULER_ID];

/** Espera antes de medir ou buscar fotos depois de uma mudança: mudanças próximas caem no mesmo job. */
export const FOLLOW_UP_DELAY_MS = 2 * 60_000;

export const verifySchedulerId = (source: VerifiableSource, destination: string) => `verify__${source}__${destination}`;
/** Rodada de recuperação na subida (o worker pode ter ficado fora no horário agendado). */
export const verifyCatchUpId = (source: VerifiableSource, destination: string) => `${verifySchedulerId(source, destination)}__catchup`;
export const discoverSchedulerId = (source: VerifiableSource, destination: string) => `discover__${source}__${destination}`;
export const discoverCatchUpId = (source: VerifiableSource, destination: string) => `${discoverSchedulerId(source, destination)}__catchup`;
export const priceSchedulerId = (source: VerifiableSource, destination: string) => `price__${source}__${destination}`;
export const priceCatchUpId = (source: VerifiableSource, destination: string) => `${priceSchedulerId(source, destination)}__catchup`;
export const mediaSchedulerId = (destination: string) => `media__daily__${destination}`;
export const measureSchedulerId = (destination: string) => `measure__daily__${destination}`;
export const measureRefreshSchedulerId = (destination: string) => `measure__refresh__${destination}`;
export const describeSchedulerId = (destination: string) => `describe__daily__${destination}`;
export const reviewsSchedulerId = (destination: string) => `reviews__daily__${destination}`;
export const reviewsCatchUpId = (destination: string) => `${reviewsSchedulerId(destination)}__catchup`;
export const newsSchedulerId = (destination: string) => `news__daily__${destination}`;
export const newsCatchUpId = (destination: string) => `${newsSchedulerId(destination)}__catchup`;
export const publishDailySchedulerId = (destination: string) => `publish__daily__${destination}`;
export const publishDedupId = (destination: string) => `publish__${destination}`;
export const mediaDedupId = (destination: string) => `media__${destination}`;
export const measureDedupId = (destination: string) => `measure__${destination}`;
export const describeDedupId = (destination: string) => `describe__${destination}`;

const keep = { removeOnComplete: { count: 200 }, removeOnFail: { count: 500 } } satisfies JobsOptions;

/** Falha do job inteiro (Chrome não subiu, banco fora): tenta de novo em 15 e 30 min. */
export const VERIFY_JOB_OPTS: JobsOptions = { ...keep, attempts: 3, backoff: { type: "exponential", delay: 15 * 60_000 } };

/** Descoberta e listas completas: tentativas espaçadas (coleta longa; bloqueio passa com o tempo). */
export const COLLECT_JOB_OPTS: JobsOptions = { ...keep, attempts: 3, backoff: { type: "exponential", delay: 30 * 60_000 } };

/** Fotos e medições agendadas: a próxima rodada pega o que esta não fez. */
export const FOLLOW_UP_JOB_OPTS: JobsOptions = { ...keep, attempts: 3, backoff: { type: "exponential", delay: 5 * 60_000 } };

/**
 * Job de acompanhamento depois de uma mudança no destino (medição ou fotos). Como na publicação, as
 * mudanças da janela caem no mesmo job, e uma mudança durante a rodada gera mais uma no fim.
 */
function followUpJob<T>(name: string, data: T, dedupId: string, delayMs: number) {
  return { name, data, opts: { ...FOLLOW_UP_JOB_OPTS, delay: delayMs, deduplication: { id: dedupId, keepLastIfActive: true } } satisfies JobsOptions };
}

export const mediaJob = (destination: string, delayMs = FOLLOW_UP_DELAY_MS) =>
  followUpJob<DestinationJobData>(JOBS.mediaIngest, { destination }, mediaDedupId(destination), delayMs);

export const measureJob = (destination: string, delayMs = FOLLOW_UP_DELAY_MS) =>
  followUpJob<MeasureJobData>(JOBS.measureRoute, { destination }, measureDedupId(destination), delayMs);

export const describeJob = (destination: string, delayMs = FOLLOW_UP_DELAY_MS) =>
  followUpJob<DescribeJobData>(JOBS.describeProperty, { destination }, describeDedupId(destination), delayMs);

/**
 * Publicação do destino depois de uma mudança. A primeira mudança abre a janela (`delay`); as
 * seguintes caem no mesmo job (deduplicação). Se chegar mudança com a publicação rodando, sai mais
 * uma no fim dela (`keepLastIfActive`): nunca duas ao mesmo tempo, nenhuma mudança esquecida.
 */
export function publishJob(destination: string, reason: AutomaticReason, delayMs: number) {
  return {
    name: JOBS.publishDestination,
    data: { destination, reason } satisfies PublishJobData,
    opts: {
      ...keep,
      delay: delayMs,
      deduplication: { id: publishDedupId(destination), keepLastIfActive: true },
      attempts: 5,
      backoff: { type: "exponential", delay: 60_000 },
    } satisfies JobsOptions,
  };
}

/** Envio dos alertas pendentes; os pedidos seguidos caem no mesmo job. Sem nova tentativa: o próximo envio já vem em 1 min. */
export function notifyJob() {
  return { name: JOBS.opsNotify, data: {}, opts: { ...keep, deduplication: { id: notifyDedupId, keepLastIfActive: true } } satisfies JobsOptions };
}

/** Rodada do `sweeper.reconcile`. Sem nova tentativa: a próxima vem em 15 min. */
export function sweeperJob() {
  return { name: JOBS.sweeperReconcile, data: {}, opts: { ...keep, deduplication: { id: sweeperDedupId } } satisfies JobsOptions };
}

/** O que a checagem de fila parada lê de um job (o BullMQ guarda `delay` desde a criação). */
export interface QueuedJob {
  id?: string;
  name: string;
  timestamp: number;
  delay?: number;
  processedOn?: number;
}

const duration = (ms: number) => {
  const min = Math.floor(ms / 60_000);
  return min >= 60 ? `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ""}` : `${min} min`;
};

/**
 * Fila parada (alerta de estado, `queue_stuck`): job rodando há mais de `QUEUE_STUCK_MS` (travou sem
 * cair), ou pronto para rodar e esperando há mais que isso (nenhum consumidor pegando). Job adiado
 * (`delayed`) não conta: ainda não chegou a hora dele.
 */
export function stuckQueueAlert(queue: string, { active, waiting }: { active: QueuedJob[]; waiting: QueuedJob[] }, now: Date): AlertInput | null {
  const t = now.getTime();
  const parts: string[] = [];
  const running = active.filter((j) => j.processedOn && t - j.processedOn > QUEUE_STUCK_MS).sort((a, b) => a.processedOn! - b.processedOn!);
  if (running.length) {
    const j = running[0]!;
    parts.push(`${j.name} (job ${j.id}) rodando há ${duration(t - j.processedOn!)}, desde ${formatWhen(new Date(j.processedOn!))}`);
  }
  const ready = (j: QueuedJob) => j.timestamp + (j.delay ?? 0);
  const late = waiting.filter((j) => t - ready(j) > QUEUE_STUCK_MS).sort((a, b) => ready(a) - ready(b));
  if (late.length) {
    const j = late[0]!;
    parts.push(`${late.length === 1 ? "1 job esperando" : `${late.length} jobs esperando`} há mais de ${duration(QUEUE_STUCK_MS)}; o mais antigo: ${j.name}, pronto desde ${formatWhen(new Date(ready(j)))}`);
  }
  if (!parts.length) return null;
  return {
    key: alertKey("queue_stuck", queue),
    level: "error",
    title: `Fila ${queue} parada`,
    body: `${parts.join("; ")}. Veja o painel da fila e o log do worker; um restart do worker devolve o job travado à fila.`,
    data: { queue, running: running.length, waiting: late.length },
  };
}

/** Esgotou as tentativas (ou o erro não admite nova tentativa): a partir daí, ninguém tenta de novo sozinho. */
export function isFinalFailure(job: Job, error: Error | undefined): boolean {
  return job.attemptsMade >= (job.opts.attempts ?? 1) || error?.name === "UnrecoverableError";
}

/**
 * Alerta de job que falhou de vez. Um problema por fila, job, fonte e destino: o mesmo job falhando
 * todo dia soma ocorrências e é reavisado a cada 24 h, não a cada rodada.
 */
export function jobFailedAlert(queue: string, job: Job, error: Error | undefined): AlertInput {
  const data = (job.data ?? {}) as { source?: string; destination?: string };
  const tries = job.attemptsMade === 1 ? "1 tentativa" : `${job.attemptsMade} tentativas`;
  const reason = (error?.message ?? job.failedReason ?? "sem mensagem de erro").slice(0, 500);
  return {
    key: alertKey("job_failed", queue, job.name, data.source, data.destination),
    level: "error",
    title: `${job.name}${data.source ? ` (${data.source})` : ""} falhou depois de ${tries}`,
    body: `${reason} · fila ${queue}, job ${job.id}`,
    destination: data.destination,
    data: { queue, job: job.name, jobId: job.id, attemptsMade: job.attemptsMade },
  };
}

/** Job da publicação diária de conferência (sem janela: o agendamento já é o horário). */
export const PUBLISH_DAILY_OPTS: JobsOptions = { ...keep, attempts: 5, backoff: { type: "exponential", delay: 60_000 } };
