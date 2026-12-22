/** 连接 PostgreSQL 用标准的 PG 环境变量（PGHOST、PGPORT、PGUSER、PGPASSWORD、PGDATABASE），由 pg 自己读取 */
export interface Config {
  port: number;
  /** 访问令牌的 SHA-256（十六进制）。令牌本身只在浏览器扩展里，服务器上没有 */
  tokenHash: Buffer;
}

export const CONFIG = Symbol('CONFIG');

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const hash = String(env.SYNC_TOKEN_HASH ?? '').trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(hash)) {
    throw new Error('缺少 SYNC_TOKEN_HASH：在扩展设置页「云端同步」生成连接码，把旁边显示的那一行填进 .env');
  }
  return { port: Number(env.PORT) || 3000, tokenHash: Buffer.from(hash, 'hex') };
}
