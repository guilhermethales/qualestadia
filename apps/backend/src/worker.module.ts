import { BullModule } from "@nestjs/bullmq";
import { type DynamicModule, Module } from "@nestjs/common";
import type { WorkerConfig } from "./config";
import { AirbnbVerifyProcessor, BookingVerifyProcessor, PublishProcessor } from "./processors";
import { QUEUES } from "./queues";
import { bullConnection } from "./redis";
import { CONFIG, DatabaseService, OtaVerifyService, PublishService, READERS, SchedulesService, adapterReaders, type OpenListingReader } from "./services";

/** Módulo do `backend-worker` (ADR-0006): filas, consumidores e agendamentos. */
@Module({})
export class WorkerModule {
  static forRoot(config: WorkerConfig, opts: { readers?: OpenListingReader } = {}): DynamicModule {
    return {
      module: WorkerModule,
      imports: [
        BullModule.forRoot({ connection: bullConnection(config.redisUrl), prefix: "qe" }),
        BullModule.registerQueue({ name: QUEUES.verifyBooking }, { name: QUEUES.verifyAirbnb }, { name: QUEUES.publish }),
      ],
      providers: [
        { provide: CONFIG, useValue: config },
        { provide: READERS, useValue: opts.readers ?? adapterReaders },
        DatabaseService,
        OtaVerifyService,
        PublishService,
        SchedulesService,
        BookingVerifyProcessor,
        AirbnbVerifyProcessor,
        PublishProcessor,
      ],
    };
  }
}
