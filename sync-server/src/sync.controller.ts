import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { parseCount, parsePush, parseRestore } from './sync.input.js';
import { SyncService } from './sync.service.js';

@Controller('v1')
export class SyncController {
  constructor(private readonly sync: SyncService) {}

  /** since 之后变过的项，按版本号从旧到新；skip 是设备 ID，不返回这台电脑自己写的 */
  @Get('changes')
  changes(@Query('since') since?: string, @Query('skip') skip?: string) {
    return this.sync.changes(parseCount(since, 0), String(skip ?? ''));
  }

  @Post('push')
  @HttpCode(200)
  push(@Body() body: unknown) {
    const { device, items } = parsePush(body);
    return this.sync.push(device, items);
  }

  /** 被改掉或删掉的旧版本，从新到旧；不带完整内容，只带开头一段 */
  @Get('history')
  history(@Query('before') before?: string, @Query('limit') limit?: string) {
    return this.sync.history(parseCount(before, 0), parseCount(limit, 200, 500));
  }

  @Post('restore')
  @HttpCode(200)
  restore(@Body() body: unknown) {
    const { device, ids } = parseRestore(body);
    return this.sync.restore(device, ids);
  }
}
