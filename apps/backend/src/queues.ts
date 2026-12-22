import type { JobsOptions } from "bullmq";
import type { PublicationReason } from "@qe/db/schema";
import type { VerifiableSource } from "@qe/ingest";

/**
 * Filas, jobs e agendamentos do worker (docs/arquitetura.md §4.9). Ids customizados usam `__` como
 * separador: o BullMQ não aceita `:`.
 *
 * - Uma fila de `ota.verify` por fonte, com um job por vez: a pausa entre páginas vale por fonte,
 *   e o Booking e o Airbnb não esperam um pelo outro.
 * - Uma fila de publicação: `publish.destination` (junta as mudanças de uma janela) e
 *   `publish.revalidate` (reenvia ao site as revalidações pendentes).
 */
export const QUEUES = {
  verifyBooking: "ota-verify-booking",
  verifyAirbnb: "ota-verify-airbnb",
  publish: "publish",
} as const;

export const VERIFY_QUEUE: Record<VerifiableSource, string> = {
  booking_coleta: QUEUES.verifyBooking,
  airbnb_coleta: QUEUES.verifyAirbnb,
};

export const VERIFIABLE_SOURCES = Object.keys(VERIFY_QUEUE) as VerifiableSource[];

export const JOBS = {
  otaVerify: "ota.verify",
  publishDestination: "publish.destination",
  publishRevalidate: "publish.revalidate",
} as const;

export interface VerifyJobData {
  source: VerifiableSource;
  destination: string;
}

export interface PublishJobData {
  destination: string;
  reason: PublicationReason;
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
 * Publicação de conferência, todo dia depois do `ota.verify`: leva ao site a mudança cujo pedido de
 * publicação se perdeu (fila fora do ar logo depois de gravar no banco, tentativas esgotadas). Sem
 * mudança, não cria versão.
 */
export const PUBLISH_DAILY_CRON = "30 6 * * *";
export const publishDailySchedulerId = (destination: string) => `publish__daily__${destination}`;

/** Reenvio das revalidações pendentes (cada uma respeita a própria espera entre tentativas). */
export const REVALIDATE_EVERY_MS = 10 * 60_000;
export const REVALIDATE_SCHEDULER_ID = "revalidate";

export const verifySchedulerId = (source: VerifiableSource, destination: string) => `verify__${source}__${destination}`;
/** Rodada de recuperação na subida (o worker pode ter ficado fora no horário agendado). */
export const verifyCatchUpId = (source: VerifiableSource, destination: string) => `${verifySchedulerId(source, destination)}__catchup`;
export const publishDedupId = (destination: string) => `publish__${destination}`;

const keep = { removeOnComplete: { count: 200 }, removeOnFail: { count: 500 } } satisfies JobsOptions;

/** Falha do job inteiro (Chrome não subiu, banco fora): tenta de novo em 15 e 30 min. */
export const VERIFY_JOB_OPTS: JobsOptions = { ...keep, attempts: 3, backoff: { type: "exponential", delay: 15 * 60_000 } };

/**
 * Publicação do destino depois de uma mudança. A primeira mudança abre a janela (`delay`); as
 * seguintes caem no mesmo job (deduplicação). Se chegar mudança com a publicação rodando, sai mais
 * uma no fim dela (`keepLastIfActive`): nunca duas ao mesmo tempo, nenhuma mudança esquecida.
 */
export function publishJob(destination: string, reason: PublicationReason, delayMs: number) {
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

/** Job da publicação diária de conferência (sem janela: o agendamento já é o horário). */
export const PUBLISH_DAILY_OPTS: JobsOptions = { ...keep, attempts: 5, backoff: { type: "exponential", delay: 60_000 } };
