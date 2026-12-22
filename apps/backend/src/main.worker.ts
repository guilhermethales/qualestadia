import "reflect-metadata";
import { Logger } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { loadWorkerConfig } from "./config";
import { assertDurableRedis } from "./redis";
import { WorkerModule } from "./worker.module";

/**
 * `backend-worker` (ADR-0006, ADR-0007): consumidores e agendamentos BullMQ, sem HTTP. Confere o
 * Redis antes de subir; no SIGTERM, espera o job em andamento terminar (o que não terminar a tempo
 * volta para a fila como travado e roda de novo: os jobs são idempotentes).
 */
async function main() {
  const config = loadWorkerConfig();
  await assertDurableRedis(config.redisUrl);
  const app = await NestFactory.createApplicationContext(WorkerModule.forRoot(config), { bufferLogs: false });
  app.enableShutdownHooks();
  new Logger("worker").log("no ar");
}

main().catch((e: unknown) => {
  new Logger("worker").error(e instanceof Error ? e.message : String(e), e instanceof Error ? e.stack : undefined);
  process.exit(1);
});
