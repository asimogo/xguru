import { randomUUID } from 'node:crypto';
import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import pg from 'pg';

/*
 * value 用 json 而不是 jsonb：扩展截断文字时可能把一个表情切成半个，jsonb 会拒绝这样的字符串，json 原样保存。
 * sync_items    每一项的当前版本；删除的项留一行标记（deleted），别的电脑才知道要删
 * sync_history  被改掉或删掉的旧版本，用来撤销
 */
const SCHEMA = `
create table if not exists sync_meta (
  id    int primary key check (id = 1),
  epoch text not null
);
create table if not exists sync_items (
  key         text primary key,
  value       json,
  deleted     boolean not null,
  hash        text not null,
  rev         bigint not null unique,
  changed_at  timestamptz not null,
  device_id   text not null,
  device_name text not null
);
create table if not exists sync_history (
  id          bigint generated always as identity primary key,
  batch       bigint not null,
  key         text not null,
  value       json not null,
  changed_at  timestamptz not null,
  device_name text not null,
  replaced_at timestamptz not null default now(),
  replaced_by text not null,
  was_delete  boolean not null
);
create index if not exists sync_history_key on sync_history (key, id desc);
create index if not exists sync_history_replaced on sync_history (replaced_at);
`;

const RETRY_MS = 3000;

@Injectable()
export class DbService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Db');
  private readonly pool = new pg.Pool({ max: 5, connectionTimeoutMillis: 5000, idleTimeoutMillis: 30000 });
  private ready = false;
  private timer?: NodeJS.Timeout;

  onModuleInit() {
    // 停电后数据库可能比本服务晚启动：连不上时继续重试，不退出
    this.pool.on('error', (err) => this.log.warn(`数据库连接断开：${err.message}`));
    void this.prepare();
  }

  async onModuleDestroy() {
    clearTimeout(this.timer);
    await this.pool.end();
  }

  private async prepare() {
    try {
      await this.pool.query(SCHEMA);
      await this.pool.query('insert into sync_meta (id, epoch) values (1, $1) on conflict do nothing', [randomUUID()]);
      this.ready = true;
      this.log.log('数据库已就绪');
    } catch (err) {
      this.log.warn(`数据库还不能用，${RETRY_MS / 1000} 秒后重试：${(err as Error).message}`);
      this.timer = setTimeout(() => void this.prepare(), RETRY_MS);
    }
  }

  async query<T extends pg.QueryResultRow>(sql: string, params: unknown[] = []): Promise<T[]> {
    return this.run(async (client) => (await client.query<T>(sql, params)).rows);
  }

  async transaction<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
    return this.run(async (client) => {
      await client.query('begin');
      try {
        const out = await fn(client);
        await client.query('commit');
        return out;
      } catch (err) {
        await client.query('rollback').catch(() => {});
        throw err;
      }
    });
  }

  private async run<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
    const unavailable = (err?: unknown) => {
      if (err) this.log.warn(`数据库暂时不可用：${(err as Error).message}`);
      return new ServiceUnavailableException({ code: 'db_unavailable', message: '数据库暂时不可用' });
    };
    if (!this.ready) throw unavailable();
    const client = await this.pool.connect().catch((err) => { throw unavailable(err); });
    let broken: Error | undefined;
    try {
      return await fn(client);
    } catch (err) {
      // 57P0x：数据库正在关闭；没有 code 的是连接中断
      const code = (err as { code?: string }).code;
      if (err instanceof Error && !('getStatus' in err) && (!code || /^(57P0|08|ECONN|EPIPE)/.test(code))) {
        broken = err;
        throw unavailable(err);
      }
      throw err;
    } finally {
      client.release(broken);
    }
  }
}
