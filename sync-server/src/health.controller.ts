import { Controller, Get } from '@nestjs/common';
import { Public } from './auth.guard.js';
import { DbService } from './db.service.js';

@Controller('health')
export class HealthController {
  constructor(private readonly db: DbService) {}

  /** 数据库连不上时返回 503，Container Manager 会显示为不健康 */
  @Public()
  @Get()
  async health() {
    await this.db.query('select 1');
    return { ok: true, service: 'xcos-sync' };
  }
}
