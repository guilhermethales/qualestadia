import { BullModule } from "@nestjs/bullmq";
import { type DynamicModule, Module } from "@nestjs/common";
import type { WorkerConfig } from "./config";
import { AirbnbSourceProcessor, BookingSourceProcessor, DatasetsProcessor, DescribeProcessor, MeasureProcessor, NewsProcessor, OpsProcessor, PublishProcessor, ReviewsProcessor } from "./processors";
import { QUEUES } from "./queues";
import { bullConnection } from "./redis";
import {
  AlertService,
  CONFIG,
  DEPS,
  DatabaseService,
  DatasetImportService,
  DescribeService,
  FollowUpService,
  LegacyQueuesCleanup,
  MeasureService,
  MediaService,
  NewsService,
  NotifyService,
  OtaDiscoverService,
  OtaVerifyService,
  PriceService,
  PublishService,
  ReviewsService,
  SchedulesService,
  SweeperService,
  realDeps,
  type WorkerDeps,
} from "./services";

/** Módulo do `backend-worker` (ADR-0006): filas, consumidores e agendamentos. */
@Module({})
export class WorkerModule {
  static forRoot(config: WorkerConfig, opts: { deps?: Partial<WorkerDeps> } = {}): DynamicModule {
    return {
      module: WorkerModule,
      imports: [
        BullModule.forRoot({ connection: bullConnection(config.redisUrl), prefix: "qe" }),
        BullModule.registerQueue(...Object.values(QUEUES).map((name) => ({ name }))),
      ],
      providers: [
        { provide: CONFIG, useValue: config },
        { provide: DEPS, useValue: { ...realDeps, ...opts.deps } },
        DatabaseService,
        AlertService,
        NotifyService,
        FollowUpService,
        OtaVerifyService,
        OtaDiscoverService,
        DatasetImportService,
        MediaService,
        MeasureService,
        DescribeService,
        PriceService,
        PublishService,
        ReviewsService,
        NewsService,
        SchedulesService,
        SweeperService,
        LegacyQueuesCleanup,
        BookingSourceProcessor,
        AirbnbSourceProcessor,
        DatasetsProcessor,
        MeasureProcessor,
        DescribeProcessor,
        ReviewsProcessor,
        NewsProcessor,
        PublishProcessor,
        OpsProcessor,
      ],
    };
  }
}
