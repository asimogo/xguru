/* 测试用的临时 PostgreSQL：真实的数据库程序，数据放在系统临时目录，结束后删除 */
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';

export function freePort() {
  return new Promise((resolve) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

export async function createDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xcos-sync-db-'));
  const port = await freePort();
  const pg = new EmbeddedPostgres({ databaseDir: dir, port, user: 'postgres', password: 'test', persistent: true, onLog: () => {}, onError: () => {}, initdbFlags: ['--encoding=UTF8', '--locale=C'] });
  await pg.initialise();
  return {
    env: { PGHOST: '127.0.0.1', PGPORT: String(port), PGUSER: 'postgres', PGPASSWORD: 'test', PGDATABASE: 'postgres' },
    client: () => pg.getPgClient(),
    start: () => pg.start(),
    stop: () => pg.stop(),
    async remove() {
      await pg.stop().catch(() => {});
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}
