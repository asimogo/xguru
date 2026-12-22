import { type DynamicModule, Module } from '@nestjs/common';
import { APP_GUARD, NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AuthGuard } from './auth.guard.js';
import { CONFIG, type Config } from './config.js';
import { DbService } from './db.service.js';
import { HealthController } from './health.controller.js';
import { SyncController } from './sync.controller.js';
import { SyncService } from './sync.service.js';

@Module({})
export class AppModule {
  static with(config: Config): DynamicModule {
    return {
      module: AppModule,
      controllers: [HealthController, SyncController],
      providers: [{ provide: CONFIG, useValue: config }, { provide: APP_GUARD, useClass: AuthGuard }, DbService, SyncService],
    };
  }
}

/** 扩展一次最多送约 1 MB；单项（近 120 天的帖子数据）可能更大 */
const BODY_LIMIT = '16mb';

export async function createApp(config: Config): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule.with(config), { logger: ['log', 'warn', 'error'] });
  app.disable('x-powered-by');
  app.useBodyParser('json', { limit: BODY_LIMIT });
  app.enableShutdownHooks();
  return app;
}
