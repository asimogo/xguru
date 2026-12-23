/*
 * 「参与筛选」的回复审核提示：回复这条帖子时，按 X 公开的代码会由哪一级模型审核（纯函数，docs/ARCHITECTURE.md §7.19）。
 *
 * 只作提示：不影响初筛分、次序、折叠、参与建议、提示词与缓存。粉丝数只用页面已经收到的，不知道就说不知道。
 * X 看的是楼主与被回复的人谁的粉丝多，不看你与对方的差距。审核用的提示词没有公开，所以这里不猜会不会被判成垃圾回复。
 */
(function (root) {
  'use strict';

  const isNode = typeof module !== 'undefined' && module.exports;

  /** 门槛抄自 X 公开代码 grox/flows/reply_spam（asOf 那天的版本），线上可能不同；X 改了只改这里 */
  const CONFIG = {
    asOf: '2026-12-23',
    grok: 250000, // 超过（不含）：由 Grok 审核
    large: 100000, // 超过（不含）：由专查垃圾回复的模型审核
    coordinated: 180000, // 楼主达到（含），而且回的是楼层里的评论：另查多个账号配合刷评
    chain: 1000, // 楼主达到（含），而且接在自己的回复后面：另查分段刷评
  };

  const low = (v) => String(v || '').replace(/^@+/, '').trim().toLowerCase();
  /** 0 可能是接口没给（radar.js），与未知同样处理 */
  const known = (n) => (Number(n) > 0 ? Number(n) : null);

  /**
   * post：{ authorHandle, authorFollowers, isReply }，要回复的那条；
   * top：它是回复时的楼主帖 { authorHandle, authorFollowers }，没见过时为空；self：当前账号。
   * 返回 { level: 'grok' | 'large' | 'normal' | 'unknown', by: 'author' | 'root' | '', handle, followers, topUnknown, coordinated }；
   * 自己的帖子、自己帖子下面的回复 X 不审核，返回 null。
   */
  function reviewOf(post, top, self) {
    if (!post || !low(post.authorHandle)) return null;
    const me = low(self);
    const nested = Boolean(post.isReply);
    if (me && (low(post.authorHandle) === me || (nested && top && low(top.authorHandle) === me))) return null;
    const author = known(post.authorFollowers);
    const above = nested ? known(top && top.authorFollowers) : null;
    const topUnknown = nested && above === null;
    const byRoot = above !== null && above > (author || 0);
    const followers = byRoot ? above : author;
    let level = 'unknown';
    if (followers > CONFIG.grok) level = 'grok';
    else if (followers > CONFIG.large) level = 'large';
    else if (author !== null && !topUnknown) level = 'normal';
    return {
      level,
      by: followers === null ? '' : byRoot ? 'root' : 'author',
      handle: String((byRoot ? top : post).authorHandle),
      followers,
      topUnknown,
      coordinated: above !== null && above >= CONFIG.coordinated,
    };
  }

  /** 名单、徽章上要不要标出来 */
  const isAlert = (r) => Boolean(r && (r.level === 'grok' || r.level === 'large'));

  /**
   * 界面文字。tag 是短标签（不用标的为空），short 给位置窄的时间线顶栏；lines 是原因与后果；more 是取决于你怎么回的另外两种情况；note 是出处。
   * tip 是悬停说明，只给要标的。
   */
  function textOf(r, en) {
    if (!r) return null;
    const L = (zh, e) => (en ? e : zh);
    const num = (n) => Number(n).toLocaleString('en-US');
    const wan = (n) => L(`${n / 10000} 万`, num(n));
    const who = r.by === 'root'
      ? L(`楼主 @${r.handle} 有 ${num(r.followers)} 粉丝`, `The thread starter @${r.handle} has ${num(r.followers)} followers`)
      : L(`作者有 ${num(r.followers)} 粉丝`, `The author has ${num(r.followers)} followers`);
    const lines = [{
      grok: () => L(`${who}，超过 ${wan(CONFIG.grok)}：你的回复会由更强的 Grok 模型审核。`, `${who}, over ${wan(CONFIG.grok)}: your reply is reviewed by the stronger Grok model.`),
      large: () => L(`${who}，超过 ${wan(CONFIG.large)}：你的回复会由专查垃圾回复的模型审核。`, `${who}, over ${wan(CONFIG.large)}: your reply is reviewed by a model built to catch reply spam.`),
      normal: () => L(`${who}，没有超过 ${wan(CONFIG.large)}：你的回复按一般模型审核。`, `${who}, not over ${wan(CONFIG.large)}: your reply gets the standard review.`),
      unknown: () => (r.topUnknown
        ? L('楼主的粉丝数未知，看不出回复由哪一级模型审核。', 'The thread starter’s follower count is unknown, so the review level is unknown.')
        : L('作者的粉丝数未知，看不出回复由哪一级模型审核。', 'The author’s follower count is unknown, so the review level is unknown.')),
    }[r.level]()];
    if (r.level === 'large' && r.topUnknown) lines.push(L('楼主的粉丝数未知，也可能由 Grok 审核。', 'The thread starter’s follower count is unknown, so Grok may review it instead.'));
    if (r.coordinated) lines.push(L(`你回的是楼层里的评论，楼主粉丝不少于 ${wan(CONFIG.coordinated)}：还会查是不是多个账号配合刷评。`, `You would be replying to a comment under an account with at least ${wan(CONFIG.coordinated)} followers: X also checks for several accounts working together.`));
    if (isAlert(r)) lines.push(L('被判成垃圾回复的，不进搜索，也不推荐给没关注你的人。', 'Replies judged as spam are left out of search and not recommended to people who don’t follow you.'));
    const note = L(`按 X ${CONFIG.asOf} 的公开代码推算，线上可能不同。只是提示，不影响分数、次序和建议。`, `Based on X’s public code of ${CONFIG.asOf}; the live system may differ. A note only: scores, order and advice are unchanged.`);
    return {
      tag: r.level === 'grok' ? L('Grok 审回复', 'Grok reviews replies') : r.level === 'large' ? L('专审回复', 'Extra reply review') : '',
      short: r.level === 'grok' ? L('Grok 审', 'Grok review') : r.level === 'large' ? L('专审', 'Extra review') : '',
      lines,
      more: [
        L('在回复里再引用一条帖子：不论对方多少粉丝，都由 Grok 审核。', 'Quoting another post inside your reply: reviewed by Grok whatever the follower count.'),
        L(`在 ${num(CONFIG.chain)} 粉丝以上的人帖子下，接着自己的回复再回：另查是不是分段刷评。`, `Replying to your own reply under an account with ${num(CONFIG.chain)}+ followers: also checked for spam split across replies.`),
        L('审核时看得到双方粉丝数、你近 24 小时的回复条数与被拉黑次数，以及这条是不是粘贴的。', 'The reviewer sees both follower counts, your replies and blocks received in the last 24 hours, and whether the reply was pasted.'),
      ],
      note,
      tip: isAlert(r) ? lines.concat(note).join('\n') : '',
    };
  }

  const api = { CONFIG, reviewOf, isAlert, textOf };
  if (isNode) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, { replyReview: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
