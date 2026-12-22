import { createHash } from 'node:crypto';
import { Injectable, NotFoundException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { DbService } from './db.service.js';
import type { Device, PushItem } from './sync.input.js';

const PAGE = 200;
/** 每一项最多留多少个旧版本、留多少天 */
const KEEP_VERSIONS = 30;
const KEEP_DAYS = 180;
/** 事务级锁的编号：写入排队进行，版本号的先后就是提交的先后，别的电脑按版本号增量读取时不会漏 */
const WRITE_LOCK = 7203114;

const ITEM_COLUMNS = 'key, value, deleted, rev, changed_at, device_name';

interface ItemRow {
  key: string;
  value: unknown;
  deleted: boolean;
  hash: string;
  rev: string;
  changed_at: Date;
  device_name: string;
}

type Write = Omit<PushItem, 'base'>;

const toItem = (r: ItemRow) => ({
  key: r.key,
  value: r.deleted ? undefined : r.value,
  deleted: r.deleted || undefined,
  rev: Number(r.rev),
  changedAt: r.changed_at.getTime(),
  device: r.device_name,
});

/** 键的顺序不同、内容相同的算同一份 */
function canonical(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonical);
  if (typeof v !== 'object' || v === null) return v;
  const o = v as Record<string, unknown>;
  return Object.fromEntries(Object.keys(o).sort().map((k) => [k, canonical(o[k])]));
}
const hashOf = (w: Pick<Write, 'value' | 'deleted'>) => (w.deleted ? '' : createHash('sha256').update(JSON.stringify(canonical(w.value))).digest('hex'));

@Injectable()
export class SyncService {
  constructor(private readonly db: DbService) {}

  async changes(since: number, skip: string) {
    const [meta] = await this.db.query<{ epoch: string; head: string | null }>('select epoch, (select max(rev) from sync_items) as head from sync_meta');
    const head = Number(meta.head ?? 0);
    const rows = await this.db.query<ItemRow>(
      `select ${ITEM_COLUMNS} from sync_items where rev > $1 and rev <= $2 and device_id <> $3 order by rev limit ${PAGE + 1}`,
      [since, head, skip],
    );
    const more = rows.length > PAGE;
    const items = rows.slice(0, PAGE).map(toItem);
    // next：下次从哪里接着读。读完时直接到 head，跳过这台电脑自己写的那些
    return { epoch: meta.epoch, head, next: more ? items[items.length - 1].rev : head, more, items };
  }

  /** 逐项写入：别的电脑先改过的不覆盖，把服务器上的那一份带回去，由扩展合并后再送 */
  push(device: Device, items: PushItem[]) {
    return this.db.transaction(async (c) => {
      const current = await this.lock(c, items.map((it) => it.key));
      const results: object[] = [];
      const writes: Write[] = [];
      for (const it of items) {
        const cur = current.get(it.key);
        if (cur ? cur.deleted === it.deleted && cur.hash === hashOf(it) : it.deleted) results.push({ key: it.key, status: 'same', rev: Number(cur?.rev ?? 0) });
        else if (cur && Number(cur.rev) !== it.base) results.push({ key: it.key, status: 'conflict', current: toItem(cur) });
        else writes.push(it);
      }
      const revs = await this.write(c, device, writes, current);
      for (const [key, rev] of revs) results.push({ key, status: 'ok', rev });
      return { results };
    });
  }

  async history(before: number, limit: number) {
    const rows = await this.db.query<{ id: string; batch: string; key: string; preview: string; changed_at: Date; device_name: string; replaced_at: Date; replaced_by: string; was_delete: boolean }>(
      `select id, batch, key, left(value::text, 200) as preview, changed_at, device_name, replaced_at, replaced_by, was_delete
         from sync_history where ($1::bigint = 0 or id < $1) order by id desc limit $2`,
      [before, limit],
    );
    return {
      entries: rows.map((r) => ({
        id: Number(r.id),
        batch: Number(r.batch),
        key: r.key,
        preview: r.preview,
        changedAt: r.changed_at.getTime(),
        device: r.device_name,
        replacedAt: r.replaced_at.getTime(),
        replacedBy: r.replaced_by,
        wasDelete: r.was_delete,
      })),
    };
  }

  /** 把选中的旧版本写回成当前版本；现在的版本同样留进历史，所以恢复也可以再撤销 */
  restore(device: Device, ids: number[]) {
    return this.db.transaction(async (c) => {
      const { rows } = await c.query<{ key: string; value: unknown }>(
        'select distinct on (key) key, value from sync_history where id = any($1::bigint[]) order by key, id',
        [ids],
      );
      if (!rows.length) throw new NotFoundException({ code: 'not_found', message: '这些旧版本已经不在了' });
      const current = await this.lock(c, rows.map((r) => r.key));
      const now = Date.now();
      const writes = rows
        .map((r): Write => ({ key: r.key, value: r.value, deleted: false, changedAt: now, log: true }))
        .filter((w) => current.get(w.key)?.hash !== hashOf(w));
      await this.write(c, device, writes, current);
      return { restored: writes.map((w) => w.key) };
    });
  }

  private async lock(c: PoolClient, keys: string[]) {
    await c.query('select pg_advisory_xact_lock($1)', [WRITE_LOCK]);
    const { rows } = await c.query<ItemRow>(`select ${ITEM_COLUMNS}, hash from sync_items where key = any($1)`, [keys]);
    return new Map(rows.map((r) => [r.key, r]));
  }

  /**
   * 版本号取「上一个加一」与当前毫秒时间中较大的：数据库从旧备份恢复之后，新的版本号仍然比各台电脑见过的都大，
   * 不会被当成已经读过而漏掉。
   */
  private async write(c: PoolClient, device: Device, writes: Write[], current: Map<string, ItemRow>) {
    const revs = new Map<string, number>();
    if (!writes.length) return revs;
    const { rows } = await c.query<{ head: string | null }>('select max(rev) as head from sync_items');
    let rev = Math.max(Number(rows[0].head ?? 0), Date.now());
    const batch = rev + 1;
    const logged: string[] = [];
    for (const w of writes) {
      const cur = current.get(w.key);
      if (w.log && cur && !cur.deleted) {
        await c.query(
          'insert into sync_history (batch, key, value, changed_at, device_name, replaced_by, was_delete) values ($1, $2, $3, $4, $5, $6, $7)',
          [batch, w.key, JSON.stringify(cur.value), cur.changed_at, cur.device_name, device.name, w.deleted],
        );
        logged.push(w.key);
      }
      rev += 1;
      await c.query(
        `insert into sync_items (key, value, deleted, hash, rev, changed_at, device_id, device_name) values ($1, $2, $3, $4, $5, $6, $7, $8)
         on conflict (key) do update set value = excluded.value, deleted = excluded.deleted, hash = excluded.hash, rev = excluded.rev,
           changed_at = excluded.changed_at, device_id = excluded.device_id, device_name = excluded.device_name`,
        [w.key, w.deleted ? null : JSON.stringify(w.value), w.deleted, hashOf(w), rev, new Date(w.changedAt), device.id, device.name],
      );
      revs.set(w.key, rev);
    }
    if (logged.length) await this.prune(c, logged);
    return revs;
  }

  private async prune(c: PoolClient, keys: string[]) {
    await c.query(
      `delete from sync_history h using (
         select id, row_number() over (partition by key order by id desc) as n from sync_history where key = any($1)
       ) old where h.id = old.id and old.n > ${KEEP_VERSIONS}`,
      [keys],
    );
    await c.query(`delete from sync_history where replaced_at < now() - interval '${KEEP_DAYS} days'`);
  }
}
