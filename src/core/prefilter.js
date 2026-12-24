/*
 * 热点「智能初筛」（按账号开关，默认关闭）：规则过滤 → 64 位 SimHash 近似去重 → 加权排序 → 按类别配额展示。
 *
 * 不改原榜：radar.items 照旧由 mergeRadar 产生。这里只另存「原榜没收、但值得参选」的候选（radar.extra），
 * 名单在显示时由 radar.items 与 radar.extra 推算，不落盘。全部是本地纯函数：不发请求、不调用 AI、没有随机数。
 * 初筛分表示推荐的先后，不是成为爆款的概率。
 */
(function (root) {
  'use strict';

  const isNode = typeof module !== 'undefined' && module.exports;
  const R = () => (isNode ? require('./radar.js') : root.XP.radar);
  const TM = () => (isNode ? require('./text-match.js') : root.XP.textMatch);
  const RG = () => (isNode ? require('./reply-guard.js') : root.XP.replyGuard);
  const LN = () => (isNode ? require('./radar-learn.js') : root.XP.radarLearn);
  const BT = () => (isNode ? require('./bait.js') : root.XP.bait);
  const RV = () => (isNode ? require('./reply-review.js') : root.XP.replyReview);

  const HOUR_MS = 3600000;

  /** 首版可调的数字都在这里 */
  const CONFIG = {
    freshMs: 2 * HOUR_MS, // 低曝光放宽只给这么新的帖子
    skewMs: 5 * 60000, // 发布时间比本机时钟晚这么多以内，按刚发布处理
    weights: { relevance: 35, velocity: 20, recency: 15, quality: 15, author: 10, novelty: 5 },
    interest: { core: 80, related: 45, extraTopic: 20, manualShare: 0.7 },
    velocityFull: 50000,
    halfLifeHours: 6,
    author: { listed: 100, other: 50 },
    novelty: { unique: 100, similar: 50 },
    baitPenalty: 20,
    tiers: [['S', 85], ['A', 70], ['B', 55], ['C', 40], ['D', 0]],
    // 去重：正文不足 minChars 个有效字符只做精确比对；汉明距离 ≤dup 才可能折叠，≤similar 只标记相似；
    // 折叠还要求一方完整包含另一方，多出来的不超过 maxExtra 个有效字符
    dedupe: { minChars: 30, dup: 3, similar: 6, maxExtra: 12 },
    // 参与比较、入选、首屏的名额，各类别合计等于 total
    compare: { total: 120, core: 72, related: 24, hot: 18, explore: 6 },
    list: { total: 40, core: 24, related: 8, hot: 6, explore: 2 },
    home: { total: 15, core: 9, related: 3, hot: 2, explore: 1 },
    maxText: 3000, // 另存的候选最多保留这么多字
    maxHandled: 60, // 处理过的另外保留这么多条，不占上面的名额
  };
  const MAX_INTEREST_LEN = 2000;
  const MAX_TOPICS = 40;
  const MAX_ALIASES = 12;

  const low = (v) => String(v || '').replace(/^@+/, '').trim().toLowerCase();
  const lettersIn = (s) => (String(s).match(/[\p{L}\p{N}]/gu) || []).length;

  /* ---------- 账号设置 ---------- */

  function cleanInterest(v) {
    return typeof v === 'string' ? v.replace(/\u0000/g, '').replace(/\r\n?/g, '\n').trim().slice(0, MAX_INTEREST_LEN) : '';
  }

  /** 当前账号的开关与兴趣；缺失或损坏时按关闭、空白处理 */
  function readPrefs(acct) {
    const p = (acct && acct.radarPrefilter) || {};
    return { enabled: p.enabled === true, core: cleanInterest(p.core), related: cleanInterest(p.related), feed: p.feed === true, fold: p.fold === true, engage: p.engage !== false };
  }

  /** 「参与筛选」：初筛打开时默认生效，可单独关闭；关闭后筛选与评估都和加入它之前一样 */
  function engageOn(acct) {
    const p = readPrefs(acct);
    return p.enabled && p.engage;
  }

  /** 时间线标分：初筛与它自己的开关都打开才算 */
  function feedOn(acct) {
    const p = readPrefs(acct);
    return p.enabled && p.feed;
  }

  /** 时间线折叠：标分打开时才有 */
  const foldOn = (acct) => feedOn(acct) && readPrefs(acct).fold;

  function savePrefs(acct, patch) {
    acct.radarPrefilter = readPrefs({ radarPrefilter: Object.assign(readPrefs(acct), patch) });
    return acct.radarPrefilter;
  }

  /**
   * 每行一个主题，同行以半角或全角逗号分隔别名，第一栏是显示名称。
   * 名称相同（不分简繁、大小写）的行并成一个主题；核心与相关都写了的算核心。
   */
  function parseTopics(prefs) {
    const byName = new Map();
    for (const group of ['core', 'related']) {
      for (const line of prefs[group].split('\n')) {
        const words = line.split(/[,，]/).map((w) => w.trim()).filter(Boolean).slice(0, MAX_ALIASES);
        const id = words.length ? TM().foldText(words[0]) : '';
        if (!id) continue;
        if (!byName.has(id) && byName.size >= MAX_TOPICS) continue;
        const topic = byName.get(id) || { name: words[0], group, words: [] };
        topic.words.push(...words);
        byName.set(id, topic);
      }
    }
    return [...byName.values()];
  }

  /* ---------- 规则与相关性 ---------- */

  /** handled：当前账号处理过的帖子 { <推文 ID>: { choice, at } }；拿不到时为空，就当没有这项资料 */
  function contextOf(acct, now, blocked, handled) {
    const topics = parseTopics(readPrefs(acct));
    const engage = engageOn(acct);
    const done = engage && handled && typeof handled === 'object' ? handled : null;
    const profile = R().extractCreatorProfile(acct.posts);
    const bms = acct.benchmarks && Array.isArray(acct.benchmarks.list) ? acct.benchmarks.list : [];
    return {
      now,
      engage,
      handled: done,
      handledPosts: done ? handledPosts(acct, done) : [],
      self: low(acct.handle),
      day: new Date(now).toISOString().slice(0, 10), // UTC 日期：只用来让探索位每天换一批
      topics,
      // 关键词的 raw 换成主题序号，一次匹配就得到命中的主题，同一主题的别名不会重复计
      keywords: topics.flatMap((t, i) => TM().compileKeywords(t.words).map((k) => Object.assign(k, { raw: i }))),
      profile,
      hasHistory: profile.keywords.length > 0,
      listed: new Set(bms.map((b) => low(b && b.handle)).filter(Boolean)),
      learn: LN().modelOf(acct),
      blocked: new Set(RG().ensureReplyGuardState(acct).blacklist.map((b) => low(b && b.handle)).concat((blocked || []).map(low))),
    };
  }

  /** 发布多久了；发布时间明显在未来（时钟或数据异常）时为 null */
  function ageOf(t, now) {
    const age = now - Number(t.createdAt);
    return Number.isFinite(age) && age >= -CONFIG.skewMs ? Math.max(0, age) : null;
  }

  /** 与曝光无关的排除规则，和原榜相同，另加黑名单、无效 ID 与没有文字的正文；anyAge 为真时不限 24 小时 */
  function isUsable(t, ctx, anyAge) {
    if (!t || !/^\d+$/.test(String(t.id || '')) || t.isRetweet || t.isReply) return false;
    const author = low(t.authorHandle);
    if (!author || author === ctx.self || ctx.blocked.has(author)) return false;
    const age = ctx.now - Number(t.createdAt);
    if (!anyAge && !(Math.abs(age) <= R().RADAR_WINDOW_MS)) return false;
    return Number(t.views) > 0 && lettersIn(t.text) > 0;
  }

  function relevanceOf(t, ctx) {
    const hit = new Set([t.text, t.translatedText].flatMap((s) => TM().matchKeywords(s, ctx.keywords)));
    const names = (group) => ctx.topics.filter((x, i) => x.group === group && hit.has(i)).map((x) => x.name);
    const core = names('core');
    const related = names('related');
    const history = R().matchRelevance(t, ctx.profile);
    const { interest } = CONFIG;
    let manual = null;
    if (ctx.topics.length) {
      manual = hit.size ? Math.min(100, (core.length ? interest.core : interest.related) + interest.extraTopic * (hit.size - 1)) : 0;
    }
    const past = ctx.hasHistory ? history.matchScore : null;
    const score = manual !== null && past !== null
      ? interest.manualShare * manual + (1 - interest.manualShare) * past
      : manual !== null ? manual : past;
    return { core, related, history, manual, past, score };
  }

  /** core / related / other。设了手动兴趣就只认手动核心词，旧赛道的历史分最多算「相关」 */
  function groupOf(rel, ctx) {
    if (ctx.topics.length) return rel.core.length ? 'core' : rel.related.length || rel.history.isHighMatch ? 'related' : 'other';
    return rel.history.isHighMatch ? 'core' : rel.history.matchScore > 0 ? 'related' : 'other';
  }

  /* 引流模板：同一条规则里的几组词都出现才算；带分析、讨论口吻的不算 */
  const BAIT_RULES = [
    [/互粉|互关|互相关注|互[赞讚]|follow ?back|\bf4f\b|follow for follow|like for like/, /必回|秒回|回关|有来有往|留(?:言|下|个)|扣 ?1|评论区(?:扣|留|见|集合)|drop your|comment below|reply with|say hi/],
    [/抽奖|抽 ?\d+ ?[位人名个]|giveaway/, /关注|\bfollow\b/, /转发|转推|转帖|评论|点[赞讚]|\brt\b|retweet|repost|\blike\b|\btag\b/],
  ];
  const ANALYSIS_RE = /为什么|为何|分析|现象|套路|骗局|警惕|别信|研究|复盘|观察|拆解|算法|\bwhy\b|analy[sz]|\bscams?\b|beware|\bstudy\b|algorithm/;

  function isBait(text) {
    const s = TM().foldText(text);
    return !ANALYSIS_RE.test(s) && BAIT_RULES.some((rule) => rule.every((re) => re.test(s)));
  }

  /* ---------- 计分 ---------- */

  /** 互动质量 0–100：原热度分的三个互动子项，分母为 0 或用到的计数未知的不计入 */
  function qualityOf(t) {
    const unknown = (k) => !(Number(t[k]) > 0) && Array.isArray(t.missingMetrics) && t.missingMetrics.includes(k);
    const parts = R().engagementParts(t).parts.filter((p) => p.valid && !p.uses.some(unknown));
    const max = parts.reduce((sum, p) => sum + p.max, 0);
    return max ? (parts.reduce((sum, p) => sum + p.score, 0) / max) * 100 : null;
  }

  /** 按有值的分项加权平均，再扣罚分（学习的加减分并在里面）；没有任何分项时为 null */
  function totalOf(parts, penalty) {
    let sum = 0;
    let weight = 0;
    for (const [k, w] of Object.entries(CONFIG.weights)) {
      if (!Number.isFinite(parts[k])) continue;
      sum += w * parts[k];
      weight += w;
    }
    return weight ? Math.max(0, Math.min(100, sum / weight - penalty)) : null;
  }

  function tierOf(score) {
    return score === null ? '' : CONFIG.tiers.find(([, min]) => score >= min)[0];
  }

  /** 一条推文的参选资料（新颖度去重后才有）；不合格返回 null。inFeed：时间线上的单条评分，不看曝光门槛与 24 小时 */
  function evaluate(t, ctx, inFeed) {
    if (!isUsable(t, ctx, inFeed)) return null;
    const rel = relevanceOf(t, ctx);
    const age = ageOf(t, ctx.now);
    const fresh = age !== null && age <= CONFIG.freshMs;
    if (!inFeed && t.views < R().RADAR_MIN_VIEWS && !(fresh && (rel.core.length || rel.history.isHighMatch))) return null;
    const heat = R().scoreTweet(t, ctx.now);
    const { author } = CONFIG;
    const parts = {
      relevance: rel.score,
      velocity: age === null ? null : 100 * Math.min(1, Math.log1p(heat.velocity) / Math.log1p(CONFIG.velocityFull)),
      recency: age === null ? null : 100 * 2 ** (-age / HOUR_MS / CONFIG.halfLifeHours),
      quality: qualityOf(t),
      author: ctx.listed.size ? (ctx.listed.has(low(t.authorHandle)) ? author.listed : author.other) : null,
      novelty: null,
    };
    // cutBait：正文另存时截短过，诱导的话可能在截掉的部分里
    const bait = ctx.engage ? BT().detect(t.text) || (t.cutBait ? { kind: t.cutBait, detail: '' } : null) : null;
    const basePenalty = isBait(t.text) ? CONFIG.baitPenalty : 0; // 「参与筛选」关闭时的罚分
    const penalty = !ctx.engage ? basePenalty : bait ? CONFIG.baitPenalty : 0;
    const learn = LN().adjust(ctx.learn, t);
    return { id: String(t.id), tweet: t, rel, age, fresh, heat, parts, bait, twin: null, basePenalty, penalty, learn, group: groupOf(rel, ctx), score: totalOf(parts, penalty - learn.points) };
  }

  /** 分数高的在前；平手时较早发布的在前，再按 ID */
  function byScore(a, b) {
    return (b.score === null ? -1 : b.score) - (a.score === null ? -1 : a.score)
      || a.tweet.createdAt - b.tweet.createdAt || (a.id < b.id ? -1 : 1);
  }

  /* ---------- 近似去重 ---------- */

  const CJK = '\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Thai}\\p{Script=Lao}\\p{Script=Khmer}\\p{Script=Myanmar}';
  const RUN_RE = new RegExp(`[${CJK}]+|[^\\s${CJK}]+`, 'gu');
  const CJK_RE = new RegExp(`[${CJK}]`, 'u');
  const CJK_SPACE_RE = new RegExp(`(?<=[${CJK}]) | (?=[${CJK}])`, 'gu');
  const TRACKING_RE = /^(?:utm_\w+|fbclid|gclid|dclid|msclkid|igsh(?:id)?|mc_[ce]id|ref|ref_src|ref_url|spm|si)$/i;
  /** 多出来的文字里有这些就不折叠：数字、金额、百分比、疑问、否定与更正、不确定的语气 */
  const FACT_RE = /[\p{N}\p{Sc}%‰?零一二两三四五六七八九十百千万亿兆倍不没无非未否别勿假误吗]|取消|更正|纠正|澄清|辟谣|撤回|撤销|推翻|暂停|推迟|终止|中止|延期|传闻|据传|không|chưa|\b(?:not?|never|without|den(?:y|ies|ied)|false|fake|cancel\w*|correct\w*|retract\w*|clarif\w*|debunk\w*|suspend\w*|delay\w*|postpone\w*|updated?|may|might|could|reportedly|allegedly|rumou?r\w*|(?:do|does|did|is|are|was|were|has|have|had|ca|wo|would|could|should)nt)\b/u;

  /** 外链去掉追踪参数；X 自己的链接与没展开的 t.co 不算外链（引用来源另看 quotedStatusId） */
  function cleanLink(raw) {
    let u;
    try { u = new URL(raw); } catch (e) { return ''; }
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    if (/^(?:t\.co|(?:\w+\.)?(?:x|twitter)\.com)$/.test(host)) return '';
    const query = [...u.searchParams].filter(([k]) => !TRACKING_RE.test(k)).map((kv) => kv.join('=')).sort().join('&');
    return host + u.pathname.replace(/\/+$/, '') + (query ? `?${query}` : '');
  }

  /**
   * 比对用的正文：全半角、大小写、繁简、空白、标点统一；保留数字与小数点、货币、百分比、正负与大小于号、问号。
   * 表情只在短文里保留（短文只做精确比对，「BTC 📈」与「BTC 📉」不是同一条）。
   */
  function normalizeText(raw, keepEmoji) {
    // \ufe0f 等是表情的显示修饰与零宽字符，看不见但会让两份相同的稿不相等
    const s = TM().foldText(raw).replace(/[\ufe00-\ufe0f\u20e3\u200b-\u200d\u2060]/g, '').replace(/https?:\/\/\S+/g, ' ').replace(/['’]/g, '').replace(/(\d),(?=\d{3}(?!\d))/g, '$1');
    const digit = (c) => c >= '0' && c <= '9';
    return s.replace(/[^\p{L}\p{M}\p{N}\p{Sc}%‰?\s]/gu, (c, i) => {
      const before = s[i - 1] || ' ';
      const after = s[i + c.length] || ' ';
      if (digit(before) && digit(after)) return c;
      if (/[+\-−<>≥≤≈]/.test(c) && /[\d\p{Sc}]/u.test(after) && !/[a-z\d]/.test(before)) return c; // 「增长-5%」留、「covid-19」不留
      return keepEmoji && /\p{Extended_Pictographic}/u.test(c) ? c : ' ';
    }).replace(/\s*\?+/g, '?').replace(/\s+/g, ' ').replace(CJK_SPACE_RE, '').trim();
  }

  /** 中文等不分词的文字取二元组，其余按词 */
  function tokensOf(norm) {
    const out = [];
    for (const run of norm.match(RUN_RE) || []) {
      if (!CJK_RE.test(run)) out.push(run);
      else {
        const chars = [...run];
        if (chars.length === 1) out.push(run);
        for (let i = 0; i + 1 < chars.length; i++) out.push(chars[i] + chars[i + 1]);
      }
    }
    return out;
  }

  /** 两个互相独立的 32 位哈希，合成 64 位（与 cyrb53 相同的混合方式） */
  function hash64(s) {
    let a = 0xdeadbeef;
    let b = 0x41c6ce57;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      a = Math.imul(a ^ c, 2654435761);
      b = Math.imul(b ^ c, 1597334677);
    }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return [a >>> 0, b >>> 0];
  }

  /** 64 位 SimHash，写成 16 位十六进制字符串 */
  function simhash(norm) {
    const votes = [new Int32Array(32), new Int32Array(32)];
    for (const tok of tokensOf(norm)) {
      hash64(tok).forEach((h, half) => {
        for (let i = 0; i < 32; i++) votes[half][i] += (h >>> i) & 1 ? 1 : -1;
      });
    }
    return votes.map((v) => v.reduce((h, n, i) => (n > 0 ? h | (1 << i) : h), 0) >>> 0).map((h) => h.toString(16).padStart(8, '0')).join('');
  }

  function hamming(x, y) {
    let n = 0;
    for (const at of [0, 8]) {
      for (let v = parseInt(x.slice(at, at + 8), 16) ^ parseInt(y.slice(at, at + 8), 16); v; v &= v - 1) n++;
    }
    return n;
  }

  /** 比对资料。只看原文，不看译文；另存时截短过的正文带着全文的哈希（cut），全文不同就不会当成同一条 */
  function docOf(t) {
    const { text, cut } = compactText(t);
    const plain = normalizeText(text, false);
    const long = lettersIn(plain) >= CONFIG.dedupe.minChars;
    const links = (Array.isArray(t.links) ? t.links : []).concat(String(text).match(/https?:\/\/[^\s\u3000-\u303f\uff00-\uffef]+/g) || []).map(cleanLink).filter(Boolean);
    return {
      text: long ? plain : normalizeText(text, true),
      hash: long ? simhash(plain) : '',
      source: [t.quotedStatusId || '', [...new Set(links)].sort().join(' '), cut].join('|'),
    };
  }

  /**
   * 两条是不是同一篇稿。正文中间改动一两个字就可能改变意思（宣布 / 否认、越南 / 泰国、2 亿 / 3 亿），
   * 所以只有一方完整包含另一方、多出来的只是「快讯」「via @某某」这类短文字时才折叠；说不准的都分开保留。
   */
  function isSamePost(a, b) {
    const { dup, maxExtra } = CONFIG.dedupe;
    if (a.source !== b.source) return false;
    if (a.text === b.text) return true;
    if (!a.hash || !b.hash || hamming(a.hash, b.hash) > dup) return false;
    const [long, short] = a.text.length >= b.text.length ? [a.text, b.text] : [b.text, a.text];
    const at = long.indexOf(short);
    if (at < 0) return false;
    const before = long.slice(0, at);
    const after = long.slice(at + short.length);
    // 多出来的连着同一个词（likely → unlikely）
    const glued = (x, y) => /[\p{L}\p{N}]/u.test(x) && /[\p{L}\p{N}]/u.test(y) && !CJK_RE.test(x) && !CJK_RE.test(y);
    if (glued(before.slice(-1), short[0]) || glued(short.slice(-1), after.slice(0, 1))) return false;
    const extra = `${before} ${after}`;
    return lettersIn(extra) <= maxExtra && !FACT_RE.test(extra);
  }

  /** 'same' 折叠 | 'similar' 只标记 | '' 各自独立 */
  function relate(a, b) {
    if (isSamePost(a, b)) return 'same';
    if (!a.hash || !b.hash) return '';
    const d = hamming(a.hash, b.hash);
    return d > CONFIG.dedupe.dup && d <= CONFIG.dedupe.similar ? 'similar' : '';
  }

  /**
   * 处理过、而且正文还在手上的帖子，用来认同一篇稿；只看账号现有的候选，factsOf 可补上本页收到的资料。
   * 页面资料没有外链清单，带外链的说不准是不是同一篇，不用。
   */
  function handledPosts(acct, handled, factsOf) {
    const byId = new Map(R().radarTweets(acct).map((t) => [String(t.id), t]));
    return Object.keys(handled).flatMap((id) => {
      const t = byId.get(id) || comparable(factsOf && factsOf(id));
      return t ? [{ id, choice: handled[id].choice, url: t.url, authorHandle: t.authorHandle, doc: docOf(t) }] : [];
    });
  }

  const comparable = (facts) => (facts && facts.source === 'graphql' && !facts.hasLink ? facts : null);

  /** 与处理过的哪一条是同一篇稿；自己不算，说不准的不算 */
  const twinOf = (posts, id, doc) => posts.find((p) => p.id !== id && relate(p.doc, doc) === 'same') || null;

  /** entries 已按分数排好。逐条只和各组代表比，不沿着相似关系传递；返回代表，折叠的放在 similar 里 */
  function dedupe(entries) {
    const reps = [];
    for (const e of entries) {
      e.doc = e.doc || docOf(e.tweet);
      e.similar = [];
      const links = reps.map((r) => relate(r.doc, e.doc));
      const same = links.indexOf('same');
      if (same >= 0) {
        reps[same].similar.push(e);
        reps[same].twin = reps[same].twin || e.twin;
        continue;
      }
      links.forEach((kind, i) => {
        if (kind !== 'similar') return;
        // 两条相似时，后发的那条算不新颖
        const [first, later] = [reps[i], e].sort((x, y) => x.tweet.createdAt - y.tweet.createdAt || (x.id < y.id ? -1 : 1));
        later.near = later.near || first.id;
      });
      reps.push(e);
    }
    if (entries.length > 1) {
      for (const e of reps) {
        e.parts.novelty = e.near ? CONFIG.novelty.similar : CONFIG.novelty.unique;
        e.score = totalOf(e.parts, e.penalty - e.learn.points);
      }
    }
    return reps.sort(byScore);
  }

  /* ---------- 对口 / 不要 ---------- */

  const keyOf = (doc) => TM().hashText(`${doc.text}|${doc.source}`);

  /** 记下反馈（1 对口、-1 不要、0 撤销）。先找候选里的；时间线上的帖子可能不在候选里，用传进来的 tweet */
  function vote(acct, id, v, now, tweet) {
    if (!v) {
      LN().undo(acct, id, now);
      return;
    }
    const t = R().radarTweets(acct).find((x) => String(x.id) === String(id)) || tweet;
    if (t) LN().vote(acct, t, v, keyOf(docOf(t)), now);
  }

  /** 时间线用：正文与点过 ✕ 的完全相同；短文相同很常见，不算 */
  function isRejected(doc, votes) {
    if (!doc.hash) return false;
    const key = keyOf(doc);
    return Object.values(votes).some((x) => x.v < 0 && x.key === key);
  }

  /** 标过「不要」的稿子：这一组里任何一条标过，或正文与标过的完全相同，就整组移出名单；rejectedBy 是起作用的反馈 */
  function splitRejected(reps, votes) {
    const no = Object.entries(votes).filter(([, x]) => x.v < 0);
    if (!no.length) return { kept: reps, rejected: [] };
    for (const r of reps) {
      const group = [r].concat(r.similar);
      const ids = new Set(group.map((e) => e.id));
      const keys = new Set(group.map((e) => keyOf(e.doc)));
      r.rejectedBy = no.filter(([id, x]) => ids.has(id) || keys.has(x.key)).map(([id]) => id);
    }
    return { kept: reps.filter((r) => !r.rejectedBy.length), rejected: reps.filter((r) => r.rejectedBy.length) };
  }

  /* ---------- 名额 ---------- */

  const isLow = (e) => e.score === null || tierOf(e.score) === 'D';
  /** 索取互动的、同稿处理过的：先让给别的候选，不够时才候补 */
  const isBackup = (e) => Boolean(e.bait || e.twin);

  /** 显示的次序：低分的在最后；同样不低时，候补的在后面。没有候补时就是按分数排 */
  const byRank = (a, b) => isLow(a) - isLow(b) || isBackup(a) - isBackup(b) || byScore(a, b);

  /**
   * 从 pool（已按初筛分排好）里按类别取到 quota.total 条，不够的按初筛分补；chosen 是已经选走的，算进名额。
   * 低分的只能进探索位，或在 allowLow 时用来补足。候补的等其他候选（包括跨类别补位）都取完，再按同样的规则取。
   */
  function pick(pool, quota, ctx, chosen, allowLow) {
    const used = new Set(chosen);
    const out = [];
    const take = (slot, list, room) => {
      for (const e of list) {
        if (room <= 0 || used.size >= quota.total) return;
        if (used.has(e)) continue;
        used.add(e);
        e.slot = slot || (e.group === 'other' ? 'hot' : e.group);
        out.push(e);
        room--;
      }
    };
    const left = (slot) => quota[slot] - chosen.concat(out).filter((e) => e.slot === slot).length;
    // 探索位：按账号、日期与帖子 ID 的哈希取，同一天里重绘不会换
    const key = (e) => TM().hashText(`${ctx.self}|${ctx.day}|${e.id}`);
    const rounds = [pool.filter((e) => !isBackup(e)), pool.filter(isBackup)];
    for (const list of rounds) {
      const good = list.filter((e) => !isLow(e));
      const other = list.filter((e) => e.group === 'other');
      for (const g of ['core', 'related']) take(g, good.filter((e) => e.group === g), left(g));
      take('hot', other.filter((e) => !isLow(e)).sort((a, b) => b.heat.score - a.heat.score || byScore(a, b)), left('hot'));
      take('explore', other.map((e) => [key(e), e]).sort((a, b) => (a[0] < b[0] ? -1 : 1)).map((x) => x[1]), left('explore'));
      take('', good, quota.total);
    }
    if (allowLow) for (const list of rounds) take('', list, quota.total);
    return out;
  }

  /** 处理过的不参选；点过 ✕ 的照旧归「不要」 */
  const isDone = (id, ctx) => Boolean(ctx.handled && ctx.handled[id]) && !((ctx.learn.votes[id] || {}).v < 0);

  /** 合格的推文按初筛分排好，最多留 compare.total 条去比较；各类别都留了名额。处理过的不占名额 */
  function shortlist(tweets, ctx, findTwins) {
    const list = tweets.filter((t) => !isDone(String(t.id), ctx)).map((t) => evaluate(t, ctx)).filter(Boolean).sort(byScore);
    if (findTwins && ctx.handledPosts.length) {
      for (const e of list) {
        e.doc = docOf(e.tweet);
        e.twin = twinOf(ctx.handledPosts, e.id, e.doc);
      }
    }
    return list.length <= CONFIG.compare.total ? list : pick(list, CONFIG.compare, ctx, [], true).sort(byScore);
  }

  /* ---------- 采集时：只存原榜没收的候选 ---------- */

  /** bait 是用全文判断出的诱导：截短后可能看不出来，另外记下 */
  function compactText(t, bait) {
    const text = String(t.text || '');
    if (text.length <= CONFIG.maxText) return { text, cut: t.cut || '' };
    return Object.assign({ text: text.slice(0, CONFIG.maxText), cut: TM().hashText(text) }, bait ? { cutBait: bait.kind } : {});
  }

  /**
   * 在 mergeRadar 之后调用：acct.radar 是新的原榜，prevRadar 是合并前的。关闭时不收新的，只清掉过期的。
   * 不改动 incoming（对标与候选发现还要用）。handled 见 contextOf：处理过的另外保留，不占参选的名额。
   */
  function updateExtra(acct, prevRadar, incoming, now, handled) {
    const byId = new Map(R().radarTweets({ radar: prevRadar }).reverse().map((t) => [String(t.id), t]));
    let extra;
    if (readPrefs(acct).enabled) {
      for (const raw of Array.isArray(incoming) ? incoming : []) {
        if (!raw || !raw.id) continue;
        const id = String(raw.id);
        const t = Object.assign(R().mergeSeen(byId.get(id), raw, now), { id, cut: '' });
        delete t.cutBait; // 又收到全文，重新判断
        byId.set(id, t);
      }
      const listed = new Set(acct.radar.items.map((t) => String(t.id)));
      const ctx = contextOf(acct, now, null, handled);
      const all = [...byId.values()];
      const done = all.filter((t) => isDone(String(t.id), ctx) && !listed.has(String(t.id)))
        .sort((a, b) => ctx.handled[b.id].at - ctx.handled[a.id].at).slice(0, CONFIG.maxHandled).map((t) => evaluate(t, ctx)).filter(Boolean);
      extra = shortlist(all, ctx).filter((e) => !listed.has(e.id)).concat(done).map((e) => (
        // 与原榜条目同样的字段，借势写等按 ID 找来源的地方可以直接用
        Object.assign({}, e.tweet, compactText(e.tweet, e.bait), { translatedText: String(e.tweet.translatedText || '').slice(0, CONFIG.maxText) }, e.heat, e.rel.history)
      ));
    } else {
      extra = ((prevRadar && prevRadar.extra) || []).filter((t) => t && now - t.createdAt <= R().RADAR_WINDOW_MS);
    }
    if (extra.length) acct.radar.extra = extra;
    else delete acct.radar.extra;
  }

  /* ---------- 显示时：推算名单 ---------- */

  /** 最多两条能由数据核对的理由，文字由界面按语言写 */
  function reasonsOf(e, ctx) {
    const out = [];
    if (e.bait) out.push({ kind: 'bait', bait: e.bait.kind, detail: e.bait.detail, points: e.penalty });
    if (e.twin) out.push({ kind: 'twin', url: e.twin.url, author: e.twin.authorHandle });
    const topics = e.rel.core.concat(e.rel.related);
    if (topics.length) out.push({ kind: 'topic', names: topics.slice(0, 3) });
    if (e.fresh) out.push({ kind: 'fresh', minutes: Math.max(1, Math.round(e.age / 60000)) });
    if (ctx.listed.has(low(e.tweet.authorHandle))) out.push({ kind: 'listed' });
    if (!topics.length && e.rel.history.isHighMatch) out.push({ kind: 'history', names: e.rel.history.matchedTerms.slice(0, 2) });
    if (e.heat.velocity >= 2000) out.push({ kind: 'velocity' });
    return out.slice(0, 2);
  }

  function cardOf(e, ctx) {
    return Object.assign({}, e.tweet, e.heat, e.rel.history, {
      id: e.id,
      prefilterScore: e.score,
      tier: tierOf(e.score),
      parts: e.parts,
      // 时间线折叠只看这个等级：「参与筛选」多扣的分不会让帖子被折叠
      foldTier: tierOf(totalOf(e.parts, Math.min(e.penalty, e.basePenalty) - e.learn.points)),
      penalty: e.penalty,
      bait: e.bait,
      twin: e.twin && { id: e.twin.id, url: e.twin.url, authorHandle: e.twin.authorHandle },
      backup: isBackup(e),
      group: e.group,
      slot: e.slot || '',
      near: e.near || '',
      learn: e.learn,
      vote: (ctx.learn.votes[e.id] || { v: 0 }).v,
      rejectedBy: e.rejectedBy || [],
      reasons: reasonsOf(e, ctx),
      review: ctx.engage ? RV().reviewOf(e.tweet, null, ctx.self) : null, // 只供显示，不参与排序；名单里都是原帖，没有楼主
      similar: e.similar.map((s) => s.tweet),
    });
  }

  /** 时间线上单条帖子的标记，与名单里没有相似稿的帖子同一口径；不评分的返回 null */
  function rate(t, ctx) {
    const e = evaluate(t, ctx, true);
    if (!e) return null;
    e.parts.novelty = CONFIG.novelty.unique;
    e.score = totalOf(e.parts, e.penalty - e.learn.points);
    e.similar = [];
    if (ctx.handledPosts.length) e.twin = twinOf(ctx.handledPosts, e.id, docOf(t));
    return cardOf(e, ctx);
  }

  /**
   * 首屏里同一类别、同一等级、显示的分数也相同的几条：已有评估建议「优先回复」的排到前面。
   * adviceOf(卡片) 只读现成的评估，没有的返回空；没评估过的留在原位，不为了排序去评估。
   */
  function preferReply(cards, adviceOf) {
    if (!adviceOf) return cards;
    const groups = new Map();
    cards.forEach((c, i) => {
      const action = c.prefilterScore === null ? '' : adviceOf(c);
      if (!action) return;
      const key = [c.slot, c.tier, c.backup, Math.round(c.prefilterScore)].join('|');
      groups.set(key, (groups.get(key) || []).concat({ i, c, first: action === 'PRIORITY_REPLY' }));
    });
    const out = cards.slice();
    for (const g of groups.values()) {
      const order = g.filter((x) => x.first).concat(g.filter((x) => !x.first));
      g.forEach((x, k) => { out[x.i] = order[k].c; });
    }
    return out;
  }

  /** 参与比较的候选（最多 compare.total 条）：去重与名额截断之前的那一步 */
  function compareSet(acct, now, opts) {
    const { blocked, handled } = opts || {};
    const ctx = contextOf(acct, now, blocked, handled);
    const byId = new Map(R().radarTweets(acct).reverse().map((t) => [String(t.id), t]));
    return { ctx, byId, compared: shortlist([...byId.values()], ctx, true) };
  }

  /**
   * 「选题工作台」用的候选：与名单同一批比较范围，不折叠、不按 40/15 截断，只读。
   * 点过 ✕ 的（含同一份稿）不给；初筛关闭时返回 null，由调用方改用原榜看得见的那些。
   */
  function candidates(acct, now, opts) {
    if (!acct || !readPrefs(acct).enabled) return null;
    const { ctx, compared } = compareSet(acct, now, opts);
    const { votes } = ctx.learn;
    return compared.filter((e) => !((votes[e.id] || {}).v < 0) && !isRejected(e.doc || docOf(e.tweet), votes))
      .map((e) => ({ tweet: e.tweet, score: e.score, tier: tierOf(e.score), group: e.group }));
  }

  /**
   * 智能初筛的名单。关闭时返回 null。
   * home 首屏、more 其余入选的、low 低分折叠的（探索位的低分留在原处）；ranked 是去重后的全部，供「高匹配 / 高流速」筛选；
   * rejected 是标过「不要」、已移出名单的；handled 是处理过、不再参选的，新的在前。
   * opts：{ blocked, handled, adviceOf }，后两个只在「参与筛选」打开时起作用，见 contextOf 与 preferReply。
   */
  function buildView(acct, now, opts) {
    if (!acct || !readPrefs(acct).enabled) return null;
    const { adviceOf } = opts || {};
    const { ctx, byId, compared } = compareSet(acct, now, opts);
    const done = [...byId.keys()].filter((id) => isDone(id, ctx)).map((id) => evaluate(byId.get(id), ctx)).filter(Boolean)
      .sort((a, b) => ctx.handled[b.id].at - ctx.handled[a.id].at);
    const groups = dedupe(compared);
    const { kept: reps, rejected } = splitRejected(groups, ctx.learn.votes);
    for (const e of reps) e.slot = '';
    const home = pick(reps, CONFIG.home, ctx, []);
    const rest = pick(reps, CONFIG.list, ctx, home, true);
    const folded = (e) => isLow(e) && e.slot !== 'explore';
    const cards = (list) => list.sort(byRank).map((e) => cardOf(e, ctx));
    return {
      hasInterest: ctx.topics.length > 0 || ctx.hasHistory,
      home: preferReply(cards(home), ctx.engage && adviceOf),
      more: cards(rest.filter((e) => !folded(e))),
      low: cards(rest.filter(folded)),
      ranked: cards(reps),
      rejected: cards(rejected),
      handled: done.map((e) => Object.assign(cardOf(Object.assign(e, { similar: [] }), ctx), { choice: ctx.handled[e.id].choice })),
      learn: { good: ctx.learn.good, bad: ctx.learn.bad, active: ctx.learn.active, minTotal: LN().CONFIG.minTotal, minEach: LN().CONFIG.minEach, votes: LN().listOf(ctx.learn.votes) },
      stats: { compared: compared.length, folded: reps.reduce((n, e) => n + e.similar.length, 0), selected: home.length + rest.length },
    };
  }

  /** 按条件从去重后的全部候选里筛，分段方式与 buildView 相同 */
  function filterView(view, test) {
    const hit = view.ranked.filter(test).slice(0, CONFIG.list.total);
    const good = hit.filter((c) => c.tier && c.tier !== 'D');
    return { home: good.slice(0, CONFIG.home.total), more: good.slice(CONFIG.home.total), low: hit.filter((c) => !good.includes(c)) };
  }

  const api = {
    CONFIG, readPrefs, savePrefs, engageOn, feedOn, foldOn, handledPosts, twinOf, comparable, rate, isRejected, parseTopics, contextOf, evaluate, totalOf, tierOf, isBait, normalizeText, simhash, hamming, docOf, relate, dedupe, vote, updateExtra, buildView, candidates, filterView,
  };
  if (isNode) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, { prefilter: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
