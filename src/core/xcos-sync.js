/*
 * X Creator OS · 云端同步：连接码、请求与同步过程（docs/ARCHITECTURE.md §7.15；服务端在 sync-server/）。
 *
 * 数据以本机为准：服务器关机、断网时插件照常使用，改动记在本机（dirty），连上之后再送。只在后台运行，一次只做一件事：
 *  1. 扫描：把本机存储拆成小项（xcos-sync-items.js），与上次同步时的指纹比较，找出本机改了哪些；
 *  2. 读取：向服务器要上次之后变过的项。本机没改的直接写回；两边都改过的按 Items.merge 合并或以后改的为准；
 *  3. 送出：每一项带上「我上次看到的版本号」，服务器发现别的电脑先改过时不覆盖，把它的那份带回来，回到第 2 步再合一次。
 * 连接码里的密钥只在各台电脑上；服务器只有访问令牌的 SHA-256。AI 接口设置与 API Key 用密钥加密后才送出。
 */
(function (root) {
  'use strict';

  const isNode = typeof module !== 'undefined' && module.exports;
  const Items = isNode ? require('./xcos-sync-items.js') : (root.XP && root.XP.xcosSyncItems);

  /** 连接状态：{ url, deviceId, deviceName, keys, connectedAt, lastSyncAt, pending, error, errorCode, errorAt, retryAt, fails }；页面可以读，不含密钥 */
  const CONN_KEY = 'xcos:sync';
  const SECRET_KEY = 'xcos:syncSecret';
  /** { epoch, cursor, seen: { 项: [指纹, 版本号] }, dirty: { 项: [指纹, 改动时间] }, statAt } */
  const STATE_KEY = 'xcos:syncState';

  const WAIT_MS = 3000; // 改动后稍等再送，连续的改动合成一次
  const STAT_MS = 30 * 60000; // 统计数据最多多久送一次
  const KICK_MS = 60000; // 打开或切回 X 页面时，离上次读取多久才再读
  const TIMEOUT_MS = 20000;
  const RETRY_MIN_MS = 30000;
  const RETRY_MAX_MS = 5 * 60000;
  const LOST_MS = 1500; // 同步写回后这么短的时间内又变回原样，是页面恰好存了旧内容，不是人改的
  const MAX_ROUNDS = 4;
  const CHUNK_ITEMS = 100;
  const CHUNK_CHARS = 1000000;
  /** 第一次连接选「以云端为准」时，本机内容的改动时间记成最早，任何云端内容都比它新 */
  const OLDEST = 1;

  const plain = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

  /* ---------- 连接码 ---------- */

  const CODE_RE = /^xcsync1\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{43})$/;

  function toB64u(bytes) {
    let s = '';
    for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function fromB64u(s) {
    return Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  }

  /** 只接受 https，或本机调试用的 http://localhost / 127.0.0.1；漏写 https:// 时补上 */
  function normalizeUrl(raw) {
    const s = String(raw || '').trim();
    if (!s) return '';
    try {
      const u = new URL(/^[a-z]+:\/\//i.test(s) ? s : `https://${s}`);
      const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
      if ((u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) || u.username || u.password || u.search || u.hash) return '';
      return `${u.origin}${u.pathname.replace(/\/+$/, '')}`;
    } catch (e) {
      return '';
    }
  }

  function parseCode(raw) {
    const m = CODE_RE.exec(String(raw || '').replace(/\s+/g, ''));
    if (!m) return null;
    try {
      const url = normalizeUrl(new TextDecoder().decode(fromB64u(m[1])));
      return url ? { url, secret: m[2] } : null;
    } catch (e) {
      return null;
    }
  }

  function makeCode(url, secret) {
    return `xcsync1.${toB64u(new TextEncoder().encode(url))}.${secret}`;
  }

  /** 「下载连接码」的文件：连接码单独一行，方便整行复制。文件名不含连接码与服务地址；开头的 BOM 让 Mac 与 Windows 都按 UTF-8 打开 */
  function codeFile(code, url, day) {
    return {
      name: `XGuru-连接码-${day}.txt`,
      text: `\uFEFF${[
        'XGuru 云端同步 · 连接码',
        `服务器：${url}`,
        `下载时间：${day}`,
        '',
        code,
        '',
        '怎么用：打开扩展设置页的「云端同步」，把上面 xcsync1 开头的那一整行贴到「连接码」，点「连接」。重装插件后问以哪边为准时，选「以云端为准」。',
        '这段连接码等于全部同步数据的钥匙，不要发给别人，也不要放进公开的文件夹。',
        '这个文件没有加密：存进密码管理器之后可以删掉它。',
        '重新生成连接码并换掉服务器上的 SYNC_TOKEN_HASH 之后，这个文件就作废了。',
      ].join('\r\n')}\r\n`,
    };
  }

  /** 从连接码的密钥得到两把互不相关的：访问令牌（给服务器验证）与加密密钥（不离开本机） */
  async function derive(secret) {
    const base = await crypto.subtle.importKey('raw', fromB64u(secret), 'HKDF', false, ['deriveBits', 'deriveKey']);
    const by = (info) => ({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: new TextEncoder().encode(info) });
    return {
      token: toB64u(await crypto.subtle.deriveBits(by('xcos-sync/token'), base, 256)),
      key: await crypto.subtle.deriveKey(by('xcos-sync/seal'), base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']),
    };
  }

  /** 新的连接码，和要填进服务器 .env 的那一行（只有令牌的 SHA-256，不能用来登录） */
  async function newCode(rawUrl) {
    const url = normalizeUrl(rawUrl);
    if (!url) return null;
    const secret = toB64u(crypto.getRandomValues(new Uint8Array(32)));
    const { token } = await derive(secret);
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
    return { url, code: makeCode(url, secret), tokenHash: [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('') };
  }

  /** 项的名字一起参与校验：服务器上的密文不能换到别的项上用 */
  async function seal(key, name, value) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(name) }, key, new TextEncoder().encode(JSON.stringify(value)));
    return { sealed: `${toB64u(iv)}.${toB64u(ct)}` };
  }
  async function unseal(key, name, value) {
    const [iv, ct] = String(value && value.sealed).split('.');
    const raw = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64u(iv), additionalData: new TextEncoder().encode(name) }, key, fromB64u(ct));
    return JSON.parse(new TextDecoder().decode(raw));
  }

  /* ---------- 请求 ---------- */

  const ERRORS = {
    offline: '连不上同步服务（可能是 NAS 关机、断网或隧道没启动）。改动已记在本机，连上后自动送出',
    bad_token: '连接码不对，或服务器上的 SYNC_TOKEN_HASH 换过了',
    not_service: '这个地址返回的不是同步服务。检查隧道的指向，或 Cloudflare 是否加了登录、人机验证',
    db_unavailable: '同步服务在运行，但连不上它的数据库。改动已记在本机，恢复后自动送出',
    no_permission: '没有访问这个域名的授权，请重新连接一次',
    server: '同步服务出错',
  };

  function syncError(code, detail) {
    return Object.assign(new Error(ERRORS[code] + (detail ? `：${detail}` : '')), { code });
  }

  async function request(fetchFn, conn, path, body) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
    try {
      const res = await fetchFn(`${conn.url}${path}`, {
        method: body ? 'POST' : 'GET',
        headers: Object.assign({ authorization: `Bearer ${conn.token}` }, body ? { 'content-type': 'application/json' } : {}),
        body: body ? JSON.stringify(body) : undefined,
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'manual',
        signal: ctl.signal,
      });
      const text = res.type === 'opaqueredirect' ? '' : await res.text();
      let data = null;
      try { data = JSON.parse(text); } catch (e) { /* 不是 JSON：下面按状态码判断 */ }
      if (res.ok && plain(data)) return data;
      if (plain(data) && data.code === 'bad_token') throw syncError('bad_token');
      if (plain(data) && data.code === 'db_unavailable') throw syncError('db_unavailable');
      if (res.status >= 502) throw syncError('offline'); // 隧道另一头没有响应时 Cloudflare 返回 502、52x、530
      if (plain(data) && (data.code || data.statusCode)) throw syncError('server', data.message || String(res.status));
      throw syncError('not_service');
    } catch (e) {
      throw e.code && ERRORS[e.code] ? e : syncError('offline');
    } finally {
      clearTimeout(timer);
    }
  }

  /* ---------- 同步 ---------- */

  const originOf = (url) => {
    try { return new URL(url).origin; } catch (e) { return ''; }
  };

  /**
   * 两台电脑没有同步 Key 时各用各的 AI 服务：接口换了域名、而本机存着自己的 Key，就不跟着换，
   * 免得把这家的 Key 发给另一家。
   */
  function keepsOwnAi(key, local, remote, all) {
    if (!plain(local) || !plain(remote)) return false;
    const [field, keyName] = key === 'cfg/ai' ? ['baseUrl', 'xcos:aiKey'] : key === 'set/ai' ? ['aiBaseUrl', 'xguruAiKey'] : [];
    return Boolean(field && all[keyName] && local[field] && originOf(local[field]) !== originOf(remote[field]));
  }

  /**
   * deps：area（chrome.storage.local）、fetch、now、setTimeout、wait；
   * lock(存储键列表, fn)：写续写记录时与后台自己的写入排队；hasPermission(url)：是否有该域名的授权。
   */
  function createSync(deps) {
    const { area } = deps;
    const fetchFn = deps.fetch || ((...a) => fetch(...a));
    const now = deps.now || Date.now;
    const later = deps.setTimeout || setTimeout;
    const wait = deps.wait === undefined ? WAIT_MS : deps.wait;
    const lock = deps.lock || ((keys, fn) => fn());
    /** 刚写回本机的项：项 → { before, after, value, at }。页面恰好在同一时刻存了旧内容时，用它发现并再写一次 */
    const recent = new Map();
    /** 存储键 → 最近一次变化的时间 */
    const touched = new Map();
    let creds = null;
    let timer = 0;
    let chain = Promise.resolve();

    function queued(fn) {
      const next = chain.then(fn);
      chain = next.catch(() => {});
      return next;
    }

    /** 连接信息与状态；没有连接时返回 null */
    async function open() {
      const r = (await area.get([CONN_KEY, SECRET_KEY, STATE_KEY])) || {};
      const conn = r[CONN_KEY];
      if (!plain(conn) || !r[SECRET_KEY]) return null;
      if (!creds || creds.secret !== r[SECRET_KEY]) creds = Object.assign({ secret: r[SECRET_KEY] }, await derive(r[SECRET_KEY]));
      const st = Object.assign({ epoch: '', cursor: 0, seen: {}, dirty: {}, statAt: 0 }, r[STATE_KEY]);
      return { conn, st, saved: JSON.stringify([conn, st]) };
    }

    async function save(s) {
      s.conn.pending = Object.keys(s.st.dirty).filter((k) => Items.kindOf(k) !== 'stat').length;
      const text = JSON.stringify([s.conn, s.st]);
      if (text === s.saved) return;
      await area.set({ [CONN_KEY]: s.conn, [STATE_KEY]: s.st });
      s.saved = text;
    }

    const call = (s, path, body) => request(fetchFn, { url: s.conn.url, token: creds.token }, path, body);

    /** 把本机现在的内容与上次同步时比较，记下改了哪些；at：发现改动时记的时间 */
    async function scan(s, at) {
      const { seen, dirty } = s.st;
      s.all = (await area.get(null)) || {};
      s.view = new Map(Object.entries(Items.split(s.all, { keys: s.conn.keys })).map(([k, value]) => [k, { value, hash: Items.hashOf(value) }]));
      const redo = new Map();
      for (const key of new Set([...s.view.keys(), ...Object.keys(seen), ...Object.keys(dirty)])) {
        const hash = s.view.has(key) ? s.view.get(key).hash : null;
        const r = recent.get(key);
        const when = r && (touched.get(Items.storageKeyOf(key)) || now());
        if (r && when - r.at < LOST_MS && hash === r.before && hash !== r.after) redo.set(key, r.value);
        else if (hash === (seen[key] ? seen[key][0] : null)) delete dirty[key];
        else if (!dirty[key] || dirty[key][0] !== hash) dirty[key] = [hash, at || now()];
      }
      if (redo.size) {
        await write(s, redo);
        for (const key of redo.keys()) recent.delete(key);
        await scan(s, at);
      }
    }

    async function write(s, patch) {
      const keys = [...new Set([...patch.keys()].map(Items.storageKeyOf).filter(Boolean))];
      await lock(keys, async () => {
        const { set, remove } = Items.join((await area.get(keys)) || {}, patch);
        if (Object.keys(set).length) await area.set(set);
        if (remove.length) await area.remove(remove);
      });
      for (const [key, value] of patch) {
        if (key.startsWith('key/')) continue; // Key 只由设置页写；关掉 Key 同步时它会从视野里消失，不是被改回去了
        recent.set(key, { before: s.view.has(key) ? s.view.get(key).hash : null, after: value === undefined ? null : Items.hashOf(value), value, at: now() });
      }
    }

    /** 把服务器上的内容并进本机，返回本机有几项因此变了。got：Map（项 → { value | deleted, rev, changedAt }） */
    async function take(s, got) {
      await scan(s); // 等网络的这段时间里本机可能又改了
      const { seen, dirty } = s.st;
      // 本机的改动比云端的晚；第一次连接时，云端以前删过的项不拿来删本机的
      const newer = (key, it) => Boolean(dirty[key]) && (dirty[key][1] > it.changedAt || Boolean(it.deleted && dirty[key][1] === OLDEST));
      const opt = got.get('opt/keys');
      if (opt && !newer('opt/keys', opt) && s.conn.keys !== !opt.deleted) {
        // 另一台电脑打开或关掉了「同步 API Key」
        s.conn.keys = !opt.deleted;
        await scan(s, OLDEST);
      }
      const patch = new Map();
      const times = {};
      for (const [key, it] of got) {
        const kind = Items.kindOf(key);
        if (!kind) continue;
        const local = s.view.get(key);
        const mine = local ? local.hash : null;
        let remote = it.deleted ? undefined : it.value;
        if (kind === 'sealed' && remote !== undefined) {
          remote = await unseal(creds.key, key, remote).catch(() => undefined);
          if (remote === undefined) {
            // 解不开（换过连接码，或密文被改过）：当作云端没有，本机有就重新送
            seen[key] = [null, it.rev];
            if (local && !dirty[key]) dirty[key] = [mine, now()];
            continue;
          }
        }
        // 版本号比本机见过的还小：服务器从旧备份恢复过，以本机的为准
        if (seen[key] && it.rev < seen[key][1] && !dirty[key]) dirty[key] = [mine, now()];
        const theirs = remote === undefined ? null : Items.hashOf(remote);
        // Key 在另一台电脑上清掉了，或那边关掉了 Key 同步：本机的 Key 保留
        const keep = (it.deleted && key.startsWith('key/')) || (!s.conn.keys && keepsOwnAi(key, local && local.value, remote, s.all));
        if (theirs === mine || keep) {
          seen[key] = [mine, it.rev];
          delete dirty[key];
          continue;
        }
        seen[key] = [theirs, it.rev];
        const d = dirty[key];
        const mineIsNewer = newer(key, it);
        let out = remote;
        if (d && local && remote !== undefined) out = Items.merge(key, local.value, remote, mineIsNewer);
        else if (mineIsNewer) out = local ? local.value : undefined;
        if ((out === undefined ? null : Items.hashOf(out)) !== mine) {
          patch.set(key, out);
          times[key] = out === remote ? 0 : Math.max(d[1], it.changedAt);
        }
      }
      if (!patch.size) return 0;
      await write(s, patch);
      await scan(s);
      for (const key of patch.keys()) {
        const hash = s.view.has(key) ? s.view.get(key).hash : null;
        if (times[key]) {
          if (dirty[key]) dirty[key][1] = times[key]; // 合并出来的内容要送回去
        } else {
          // 照云端写回的：以写完后本机的样子为准，本机整理格式造成的差别不当成改动
          seen[key] = [hash, seen[key][1]];
          delete dirty[key];
        }
      }
      return patch.size;
    }

    /** 读完服务器上变过的项。full：从头读一遍，全部重新比较 */
    async function pull(s, full) {
      const got = new Map();
      const { st } = s;
      let since = full ? 0 : st.cursor;
      const skip = since ? `&skip=${s.conn.deviceId}` : '';
      let epoch = st.epoch;
      for (let more = true; more;) {
        const page = await call(s, `/v1/changes?since=${since}${skip}`);
        if (typeof page.epoch !== 'string' || !Array.isArray(page.items)) throw syncError('not_service');
        if ((st.epoch && page.epoch !== st.epoch) || page.head < st.cursor) {
          // 服务器的数据库换过，或从旧备份恢复了：本机的重新送一遍，云端多出来的收下
          Object.assign(st, { epoch: page.epoch, cursor: 0, seen: {}, dirty: {} });
          await scan(s);
          return pull(s, true);
        }
        for (const it of page.items) got.set(it.key, it);
        epoch = page.epoch;
        since = page.next;
        more = Boolean(page.more);
      }
      if (full) for (const key of Object.keys(st.seen)) if (!got.has(key)) delete st.seen[key]; // 云端没有的，本机有就再送
      const changed = await take(s, got);
      Object.assign(st, { epoch, cursor: Math.max(since, st.cursor) });
      return changed;
    }

    function chunks(s, keys) {
      const out = [];
      let size = Infinity;
      for (const key of keys) {
        const n = s.view.has(key) ? JSON.stringify(s.view.get(key).value).length : 50;
        if (size + n > CHUNK_CHARS || out[out.length - 1].length >= CHUNK_ITEMS) {
          out.push([]);
          size = 0;
        }
        out[out.length - 1].push(key);
        size += n;
      }
      return out;
    }

    /** 送出改动；返回送出的条数与服务器不接受的项（别的电脑先改过） */
    async function push(s, keys) {
      const { seen, dirty } = s.st;
      const conflicts = new Map();
      let sent = 0;
      for (const part of chunks(s, keys)) {
        const items = [];
        const hashes = {};
        for (const key of part) {
          const kind = Items.kindOf(key);
          const v = s.view.get(key);
          const at = dirty[key][1];
          hashes[key] = v ? v.hash : null;
          items.push(Object.assign(
            { key, base: seen[key] ? seen[key][1] : 0, changedAt: at === OLDEST ? now() : at, log: kind === 'note' || (kind !== 'sealed' && !v) },
            v ? { value: kind === 'sealed' ? await seal(creds.key, key, v.value) : v.value } : { deleted: true }
          ));
        }
        const res = await call(s, '/v1/push', { device: { id: s.conn.deviceId, name: s.conn.deviceName }, items });
        for (const r of Array.isArray(res.results) ? res.results : []) {
          if (!(r.key in hashes)) continue;
          if (r.status === 'conflict') {
            conflicts.set(r.key, r.current);
            continue;
          }
          seen[r.key] = [hashes[r.key], r.rev];
          if (dirty[r.key] && dirty[r.key][0] === hashes[r.key]) delete dirty[r.key];
          sent += 1;
        }
        await save(s);
      }
      return { sent, conflicts };
    }

    /**
     * 同步一次。pull：就算本机没有改动也读一次；kick：刚读过就不再读；force：不管统计数据的间隔与失败后的等待；full：全部重新比较。
     * 出错时把原因记进状态并返回，不抛出。
     */
    async function cycle(opts) {
      const s = await open();
      if (!s) return null;
      const { conn, st } = s;
      await scan(s);
      const dueStats = () => opts.force || now() - st.statAt >= STAT_MS;
      const due = () => Object.keys(st.dirty).filter((k) => Items.kindOf(k) !== 'stat' || dueStats());
      const count = { pulled: 0, pushed: 0 };
      const pullNow = opts.pull && !(opts.kick && now() - (conn.lastSyncAt || 0) < KICK_MS);
      if ((!pullNow && !due().length) || (!opts.force && conn.retryAt > now())) {
        await save(s);
        return Object.assign(count, { conn });
      }
      try {
        if (deps.hasPermission && !(await deps.hasPermission(conn.url))) throw syncError('no_permission');
        await save(s); // 改动时间先存好：后台随时可能被 Chrome 结束
        count.pulled = await pull(s, opts.full);
        await save(s);
        for (let round = 0; round < MAX_ROUNDS; round++) {
          const keys = due();
          if (!keys.length) break;
          const r = await push(s, keys);
          count.pushed += r.sent;
          if (!r.conflicts.size) break;
          count.pulled += await take(s, r.conflicts);
        }
        if (dueStats()) st.statAt = now();
        for (const f of ['error', 'errorCode', 'errorAt', 'retryAt', 'fails']) delete conn[f];
        conn.lastSyncAt = now();
      } catch (e) {
        const fails = (conn.fails || 0) + 1;
        const known = ERRORS[e.code] ? e : syncError('server', e.message);
        Object.assign(conn, { error: known.message, errorCode: known.code, errorAt: now(), fails, retryAt: now() + Math.min(RETRY_MAX_MS, RETRY_MIN_MS * 2 ** (fails - 1)) });
      }
      await save(s);
      return Object.assign(count, { conn });
    }

    /* ---------- 设置页的操作 ---------- */

    /** 两边都有、内容不同、又不能取合集的项：要用户选以哪边为准 */
    function differing(local, remote) {
      return Object.keys(local).filter((k) => ['note', 'sealed'].includes(Items.kindOf(k)) && remote.has(k) && Items.hashOf(local[k]) !== remote.get(k).hash);
    }

    async function readRemote(conn) {
      const remote = new Map();
      let latest = null;
      for (let since = 0, more = true; more;) {
        const page = await request(fetchFn, conn, `/v1/changes?since=${since}`);
        if (typeof page.epoch !== 'string' || !Array.isArray(page.items)) throw syncError('not_service');
        for (const it of page.items) {
          if (it.deleted || !Items.kindOf(it.key)) continue;
          const value = Items.kindOf(it.key) === 'sealed' ? await unseal(conn.key, it.key, it.value).catch(() => undefined) : it.value;
          if (value !== undefined) remote.set(it.key, { hash: Items.hashOf(value) });
          if (!latest || it.changedAt > latest.changedAt) latest = it;
        }
        since = page.next;
        more = Boolean(page.more);
      }
      return { remote, latest };
    }

    /** prefer：'cloud' | 'local'；两边有不同的内容而没给时，不连接，把差别带回去让用户选 */
    async function connect({ code, name, prefer }) {
      const parsed = parseCode(code);
      if (!parsed) return { ok: false, code: 'bad_code', error: '连接码不完整或格式不对，请整段复制' };
      try {
        if (deps.hasPermission && !(await deps.hasPermission(parsed.url))) throw syncError('no_permission');
        const { remote, latest } = await readRemote(Object.assign({ url: parsed.url }, await derive(parsed.secret)));
        const all = (await area.get(null)) || {};
        const own = Items.hasOwnData(all);
        const diffs = own ? differing(Items.split(all, { keys: remote.has('opt/keys') }), remote) : [];
        if (diffs.length && !prefer) {
          return { ok: false, code: 'choose', diffs: diffs.map(Items.labelOf), cloud: { at: latest.changedAt, device: latest.device } };
        }
        const conn = { url: parsed.url, deviceId: toB64u(crypto.getRandomValues(new Uint8Array(16))).toLowerCase().replace(/[^a-z0-9]/g, '0'), deviceName: String(name || '').trim().slice(0, 40), keys: false, connectedAt: now(), pending: 0 };
        const st = { epoch: '', cursor: 0, seen: {}, dirty: {}, statAt: 0 };
        const s = { conn, st, saved: '' };
        await scan(s, prefer === 'local' ? Math.max(now(), latest ? latest.changedAt + 1 : 0) : OLDEST);
        await area.set({ [SECRET_KEY]: parsed.secret });
        await save(s);
        const before = Object.assign({}, all['xcos:config'] && all['xcos:config'].safety);
        const r = await cycle({ pull: true, force: true, full: true });
        if (r.conn.error) return { ok: false, code: r.conn.errorCode, error: r.conn.error, connected: true };
        const cfg = ((await area.get('xcos:config')) || {})['xcos:config'];
        const safety = (cfg && cfg.safety) || {};
        return { ok: true, pulled: r.pulled, pushed: r.pushed, risky: Object.keys(safety).filter((k) => safety[k] === true && before[k] !== true) };
      } catch (e) {
        return { ok: false, code: e.code || 'server', error: e.message };
      }
    }

    /** 断开只影响这台电脑：本机数据与云端数据都保留 */
    async function disconnect() {
      await area.remove([CONN_KEY, SECRET_KEY, STATE_KEY]);
      recent.clear();
      return { ok: true };
    }

    async function setKeys(on) {
      const s = await open();
      if (!s) return { ok: false, error: '还没有连接' };
      s.conn.keys = Boolean(on);
      await save(s);
      return result(await cycle({ pull: true, force: true }));
    }

    const result = (r) => (r ? { ok: !r.conn.error, code: r.conn.errorCode || '', error: r.conn.error || '', pulled: r.pulled, pushed: r.pushed } : { ok: false, error: '还没有连接' });

    async function handle(msg) {
      const op = msg && msg.op;
      if (op === 'connect') return connect(msg);
      if (op === 'now') return result(await cycle({ pull: true, force: true, full: true }));
      if (op === 'disconnect') return disconnect();
      if (op === 'keys') return setKeys(msg.on);
      const s = await open();
      if (!s) return { ok: false, error: '还没有连接' };
      if (op === 'code') return { ok: true, code: makeCode(s.conn.url, creds.secret) };
      try {
        if (op === 'history') return { ok: true, entries: (await call(s, `/v1/history?limit=300${msg.before ? `&before=${msg.before}` : ''}`)).entries };
        if (op === 'restore') {
          const res = await call(s, '/v1/restore', { device: { id: `${s.conn.deviceId.slice(0, 32)}restore`, name: s.conn.deviceName }, ids: msg.ids });
          const r = result(await cycle({ pull: true, force: true }));
          return r.ok ? { ok: true, restored: res.restored.length } : r;
        }
      } catch (e) {
        return { ok: false, code: e.code || 'server', error: e.message };
      }
      return { ok: false, error: '未知操作' };
    }

    function onChanged(changes, areaName) {
      const keys = areaName === 'local' ? Object.keys(changes || {}).filter(Items.isSynced) : [];
      for (const k of keys) touched.set(k, now());
      if (!keys.length || timer) return;
      timer = later(() => {
        timer = 0;
        queued(() => cycle({})).catch(() => {});
      }, wait);
    }

    /** 打开或切回 X 页面时叫一次：别的电脑可能有新内容，本机也可能有没送出去的 */
    function kick() {
      return queued(() => cycle({ pull: true, kick: true }));
    }

    return { kick, onChanged, handle: (msg) => queued(() => handle(msg)), flush: () => queued(() => cycle({})) };
  }

  const api = { CONN_KEY, SECRET_KEY, STATE_KEY, STAT_MS, OLDEST, normalizeUrl, parseCode, makeCode, codeFile, newCode, derive, seal, unseal, createSync };
  if (isNode) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, { xcosSync: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
