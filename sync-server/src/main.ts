import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { createApp } from './app.js';
import { loadConfig } from './config.js';

const log = new Logger('Main');

try {
  const config = loadConfig(process.env);
  const app = await createApp(config);
  await app.listen(config.port, '0.0.0.0');
  log.log(`同步服务已启动，端口 ${config.port}`);
} catch (err) {
  log.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}
