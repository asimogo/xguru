import { BadRequestException } from '@nestjs/common';

/** 一次推送里的一项。base 是这台电脑上次看到的版本号，0 表示没见过 */
export interface PushItem {
  key: string;
  value: unknown;
  deleted: boolean;
  base: number;
  changedAt: number;
  /** 旧版本要不要留进历史：统计数字之类频繁变化的内容不留 */
  log: boolean;
}

export interface Device {
  id: string;
  name: string;
}

const KEY_RE = /^[a-z]+(\/[A-Za-z0-9_.:-]{1,80}){1,5}$/;
const MAX_ITEMS = 500;
const MAX_CLOCK_AHEAD_MS = 60000;

const bad = (message: string) => new BadRequestException({ code: 'bad_request', message });
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;

export function parseDevice(raw: unknown): Device {
  if (!isObject(raw) || typeof raw.id !== 'string' || !/^[a-z0-9]{8,40}$/.test(raw.id)) throw bad('device 无效');
  return { id: raw.id, name: String(raw.name ?? '').trim().slice(0, 40) || raw.id.slice(0, 6) };
}

export function parsePush(body: unknown): { device: Device; items: PushItem[] } {
  if (!isObject(body) || !Array.isArray(body.items) || !body.items.length || body.items.length > MAX_ITEMS) throw bad(`items 要有 1 到 ${MAX_ITEMS} 项`);
  const latest = Date.now() + MAX_CLOCK_AHEAD_MS;
  const seen = new Set<string>();
  const items = body.items.map((it: unknown): PushItem => {
    if (!isObject(it) || typeof it.key !== 'string' || !KEY_RE.test(it.key)) throw bad('key 无效');
    if (seen.has(it.key)) throw bad(`key 重复：${it.key}`);
    seen.add(it.key);
    const deleted = it.deleted === true;
    if (!deleted && (it.value === undefined || it.value === null)) throw bad(`缺少 value：${it.key}`);
    if (!isCount(it.base) || !isCount(it.changedAt)) throw bad(`base 或 changedAt 无效：${it.key}`);
    // 电脑时间快了的话按服务器时间算，否则它的改动会一直压过别的电脑
    return { key: it.key, value: deleted ? null : it.value, deleted, base: it.base, changedAt: Math.min(it.changedAt, latest), log: it.log !== false };
  });
  return { device: parseDevice(body.device), items };
}

export function parseRestore(body: unknown): { device: Device; ids: number[] } {
  if (!isObject(body) || !Array.isArray(body.ids) || !body.ids.length || body.ids.length > MAX_ITEMS || !body.ids.every(isCount)) throw bad('ids 无效');
  return { device: parseDevice(body.device), ids: body.ids };
}

export function parseCount(raw: string | undefined, fallback: number, max = Number.MAX_SAFE_INTEGER): number {
  const n = raw === undefined || raw === '' ? fallback : Number(raw);
  if (!isCount(n)) throw bad('参数要是非负整数');
  return Math.min(n, max);
}
