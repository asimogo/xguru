/*
 * 「参与筛选」的诱导识别：作者自己是不是在用好处、口令或压力换取评论、转发、关注（纯函数，docs/ARCHITECTURE.md §7.17）。
 *
 * 热点「智能初筛」（prefilter.js）与战略价值评估（content-judge.js）共用这一份口径。
 * 只看作者自己的话：引号里引用的别人的话、对这类帖子的分析、劝阻、辟谣与转述，按分句去掉后再判断；
 * 不会因为出现「算法」「研究」这样的单个词放过整帖，只提到「评论」「转发」「抽奖」、节日祝福或一个数字也不算。
 * 这是按句式匹配的文字规则，不理解语义；拿不准的不算。
 */
(function (root) {
  'use strict';

  const isNode = typeof module !== 'undefined' && module.exports;
  const TM = () => (isNode ? require('./text-match.js') : root.XP.textMatch);

  const HAN = '\\p{Script=Han}';
  /** 指定的互动动作 */
  const ACT = '(?:评论|留言|留个?言|转发|转推|转帖|转给|转评|分享|关注|点赞|三连|互粉|互关|互赞|抽奖|扣 ?\\d|\\bcomment\\b|\\breply\\b|\\bretweet\\b|\\brepost\\b|\\brt\\b|\\bfollow\\b|\\blike\\b|\\btag\\b|\\bgiveaways?\\b|\\bshare\\b)';
  const re = (s, flags) => new RegExp(s.replace(/ACT/g, ACT).replace(/HAN/g, HAN), flags || 'u');

  /* ---------- 哪些分句是在谈论别人，不是作者自己在索取 ---------- */

  /** 「不是骗局」「没有套路」是在打包票，不算揭露 */
  const DENIAL_RE = /(?:不是|没有|绝无|并非|无|非)(?:任何|什么)?(?:骗局|套路|诈骗)/gu;
  const TALK = [
    // 劝阻：否定词紧跟着动作
    re('(?:不要|别|勿|莫|拒绝|抵制|停止|不会|不必|不用|从不|不想|懒得)[^，,]{0,8}ACT'),
    re('(?:别信|不要信|不要相信|别相信|警惕|小心|当心|谨防|提防|举报)[^，,]{0,16}ACT'),
    re("\\b(?:do not|dont|never|stop|avoid|beware|please dont|no need to|why)\\b[^,]{0,40}ACT"),
    // 分析、提问：谈论动作本身
    re('(?:分析|拆解|复盘|聊聊|谈谈|讨论|揭秘|揭露|吐槽|曝光|盘点|统计|为什么|为何|凭什么|怎么看)[^，,]{0,16}ACT'),
    re('ACT.{0,40}(?:吗|么|呢)[?？]?$'),
    // 转述：有人这样做、让别人这样做
    re('有 ?\\d+ ?多?(?:人|个|位|名)[^，,]{0,6}ACT'),
    re('(?:这类|这种|那种|那些|某些|有些|有人|很多人|不少人|总有人|满屏|到处|各种|所谓|所有)[^，,]{0,12}ACT'),
    re('(?:让|叫|求|逼|(?<![只需])要)(?:你|我|他|她|人|大家|粉丝|用户|读者|别人)们?(?:们|都|去|先|必须|得)?[^，,]{0,4}ACT'),
    re('我(?:已经|已|刚|刚刚|昨天|今天|之前|上次)?(?:也)?(?:转发|评论|留言|关注|点赞|分享)[^，,]{0,10}(?:了|过)'),
    re('我们?(?:在|把|将)[^，,]{0,10}ACT'),
    // 动作后面接着「这类帖子 / 的套路」；「我的帖子」「下面的推文」是在要人去转
    re('ACT[^，,]{0,14}(?:这类|这种|那种|之类|式|类)(?:的|HAN){0,2}(?:帖|推文|文案|营销|活动|账号|博主)'),
    re('ACT[^，,]{0,14}(?<!我|我们|本人|下面|上面|下方|上方|置顶|本号)的?(?:套路|话术|手法|骗局|伎俩|把戏|营销手段|玩法|现象|做法|风气|模式)'),
    re('ACT[^，,]{0,14}(?<!我|我们|本人|下面|上面|下方|上方|置顶|本号)的(?:帖子|推文|账号|博主|营销|行为|评论区)'),
    re('ACT[^,]{0,40}\\b(?:scams?|bait|baiting|farming|tactics?|trick|tricks|posts are|spam)\\b'),
    re('\\b(?:posts|people|accounts|they|everyone|creators|someone)\\b[^,]{0,30}ACT'),
  ];
  /** 整句的结论：前面的分句都是它在说的对象 */
  const VERDICT_RE = /(?:千万|都|全|全都)?(?:不要|别|不能|不可|切勿|勿)(?:再|去)?(?:信|相信|参加|参与|上当|理|碰|当真|照做|转|点|中招)|(?:都|全|基本|多半|大多)?(?:是|属于)(?:骗局|套路|诈骗|骗人|假的|骗子|营销号)|没人(?:真的)?(?:开奖|中奖|兑现)|最后没(?:人)?开奖|(?:is|are|its) (?:a )?(?:scam|bait|spam)|dont fall for/u;
  /** 标题式的谈论：冒号后面列的都是例子 */
  const TOPIC_RE = /(?:套路|骗局|话术|手法|现象|伎俩|现状|scams?|tactics?|bait)[^：:]{0,8}[：:]/u;

  /** 与正文同样折叠简繁、全半角、大小写；撇号去掉，中文旁边的空格去掉 */
  function fold(raw) {
    return TM().foldText(raw).replace(/['’`]/g, '').replace(re('(?<=HAN) | (?=HAN)', 'gu'), '');
  }

  const ACT_RE = re(ACT);
  const QUOTE_RE = /“([^“”]*)”|「([^「」]*)」|『([^『』]*)』|‘([^‘’]*)’|《([^《》]*)》|"([^"]*)"|(?<![\p{L}\p{N}])'([^']*)'(?![\p{L}\p{N}])/gu;

  /** 引号里有互动动作的是在引用别人的话，去掉；口令（评论“AI”领取）换成〔〕，下面的规则认得 */
  function dropMentions(raw) {
    return String(raw || '').replace(/https?:\/\/\S+/g, ' ').split('\n').map((line) => (
      line.replace(QUOTE_RE, (m, ...g) => {
        const inner = g.slice(0, 7).find((x) => x !== undefined) || '';
        return ACT_RE.test(fold(inner)) ? '〇' : `〔${inner}〕`;
      })
    )).join('\n');
  }

  /** 每句留下作者自己的分句，用逗号接回；一句都没有的去掉 */
  function ownSentences(raw) {
    const out = [];
    for (const s of dropMentions(raw).split(/(?<=[。！？!?；;\n])|(?<=[.])\s+/u)) {
      const line = fold(s).replace(DENIAL_RE, '');
      if (!line) continue;
      const clauses = line.split(/[，,]/u);
      const verdict = clauses.reduce((at, c, i) => (VERDICT_RE.test(c) ? i : at), -1);
      const topic = TOPIC_RE.test(line);
      const own = clauses.filter((c, i) => i >= verdict && !topic && !TALK.some((x) => x.test(c)) && !(i === verdict && VERDICT_RE.test(c)));
      if (own.length) out.push(own.join(','));
    }
    return out;
  }

  /** 作者自己的话：供只按单个词判断的规则（互粉、加微信）使用 */
  const ownText = (raw) => ownSentences(raw).join('\n');

  /* ---------- 明确索取互动的组合：动作 ＋ 交换条件 / 机械口令 / 强制扩散 ---------- */

  const NUM = '(?:\\d{1,3}|[一二两三四五六七八九十]{1,2})';
  /** 机械口令：带引号的字、数字、一个英文词，或常见的几个中文词；后面不能接着往下说（评论 AI 产业、打 1 折） */
  const KEYWORD = '(?:〔[^〕]{1,12}〕|(?:\\+?\\d{1,6}|[a-z][a-z0-9+]{0,15})(?=$|[^\\p{L}\\p{N}]|[领获即就后我可免拿送抽接给自来并和加转关拉私解]|发(?![展布现生言表明]))|想要|我要|要|求|已转|已关注|关键词|口令|暗号|学习|资料|报名|接)';
  const GIVE_ZH = '(?:领取|免费领|可领|就领|领(?!导|先|域|悟|略|队)|接财|接好运|接福|接运|获取|解锁|自取|包邮|送(?!别|走|到|去)|发你|发给你|发您|私发|私[信讯]你|私你|拿(?![到出下走着了])|拉你|给你发|[个逐]个发|好运|抽)';
  const RULES = [
    ['mutual', re('(?:互粉|互关|互相关注|互赞|互推)[^。]{0,20}(?:必回|秒回|回关|有来有往|留言|留下|留个|扣 ?1|评论区(?:扣|留|见|集合))|有(?:粉|关)必回|(?:follow ?back|\\bf4f\\b|follow for follow|like for like)[^.]{0,40}(?:drop your|comment below|reply with|say hi)')],
    ['raffle', re('(?:转发|转推|转帖|转评|转起来|评论|留言|关注|点赞|三连)[^。]{0,24}(?:抽奖|抽(?:取|出|送)?' + NUM + ' ?[位人名个份台]|开奖|随机抽|揪' + NUM + ' ?[位人名个])')],
    ['raffle', re('(?:抽奖|抽(?:取|出|送)?' + NUM + ' ?[位人名个份台]|送出' + NUM + ' ?[位人名个份台])[^。]{0,24}(?:(?:转发|转推|评论|留言|关注|点赞)(?:本|这|此|我|即可|并|加|就|后|参与|[+＋/、&]))')],
    ['raffle', re('(?:(?:转发|转推|三连|集赞|点赞)(?:本条|这条|此条|此帖)?(?:即可|就能?|就可以?|可以?|后|并)?|关注(?:我|本号)?(?:即可|就能?|就可以?|后))(?:免费|直接|限时)?(?:领(?!导|先|域|悟|略|队|头|袖)|解锁|送你|发你|私发|私信你)')],
    ['raffle', /\bgiveaway\b.{0,80}\b(?:rt|retweet|repost|like|comment|follow|tag)\b|\b(?:rt|retweet|repost|like|follow|comment|tag)\b.{0,60}(?:\bto (?:win|enter)\b|\bgiveaway\b)/u],
    ['comment', re('(?:评论区?|留言区?|回复|私信|扣|留下?|打出?|敲|输入)(?:里|下方|下面|区|我)?(?:扣|打出?|留下?|回复|输入|发)?[:：]?' + KEYWORD + '[^。]{0,16}?' + GIVE_ZH)],
    ['comment', re('(?:评论区|留言区|评论|留言)(?:扣|打|留(?:言|下|个)|回复|即可|就|后|免费|直接|自动)[^。]{0,16}' + GIVE_ZH)],
    ['comment', re('(?:评论|留言)(?:区)?接(?:好运|财|福)|(?:免费领取?|领取方式|想领取?的?|想要的)[^。]{0,16}(?:评论区?|留言|回复|扣|打)[:：]?' + KEYWORD)],
    ['comment', /\b(?:comment|reply|drop|type)\b(?: with)?(?: the word)?(?: an?)? ?(?:〔[^〕]{1,30}〕|(?!(?:on|in|to|about|if|what|how|why|when|section|your (?:thoughts|opinions?|views?|feedback))\b)[\p{L}\p{N}+]{1,20})(?: \w+){0,3}?(?: ?[,&+—-] ?| and | to | for | then )(?:.{0,24}?\b(?:ill|i will|well|we will|im gonna|i can)\b.{0,16}?\b(?:dm|send|share|give|drop|get|email)\b|(?:get|receive|grab|unlock|claim)\b|(?:the |my |a |an |your |free |full )+(?:\w+ ){0,2}(?:link|template|guide|pdf|file|access|prompts?|list|course|copy|playbook|ebook|doc)\b)/u],
    ['share', re('(?:转发|分享|转给|发给|转|艾特|@)[^。，,]{0,6}?(?:给|到)?(?:你的)?' + NUM + ' ?(?:个|位|名)?(?:微信)?(?:好友|朋友|亲友|兄弟|姐妹|群(?![岛众体])|人(?!民|工|才|均|次|气|数|力|类))')],
    ['share', re('不转(?:发)?(?:不是|就不是|会|就会|倒霉|必)|(?:转发|转走|分享)(?:这条|此条|本条|此|这个)?[^。，,]{0,6}(?:接好运|接财|接福|好运连连|暴富|转运|发大财|锦鲤|保平安|必过|行大运)')],
    ['share', /\b(?:tag|share (?:this |it )?with|send (?:this |it )?to|forward (?:this |it )?to) (?:\d{1,2}|two|three|four|five|ten) (?:\w+ )?(?:friends?|people|mutuals|others|groups?)\b/u],
  ];

  /** 改动前「智能初筛」的引流规则；仍然算数，只是改为在作者自己的话里判断 */
  const LEGACY_RULES = [
    ['mutual', /互粉|互关|互相关注|互[赞讚]|follow ?back|\bf4f\b|follow for follow|like for like/, /必回|秒回|回关|有来有往|留(?:言|下|个)|扣 ?1|评论区(?:扣|留|见|集合)|drop your|comment below|reply with|say hi/],
    ['raffle', /抽奖|抽 ?\d+ ?[位人名个]|giveaway/, /关注|\bfollow\b/, /转发|转推|转帖|评论|点[赞讚]|\brt\b|retweet|repost|\blike\b|\btag\b/],
  ];

  /**
   * 作者有没有明确索取互动。返回 { kind, detail } 或 null；同一帖只返回一条，命中几条规则都一样。
   * kind：raffle 用互动换抽奖 | comment 用评论换东西 | share 要求转给别人 | mutual 互粉互赞。detail 是命中的那段话，供核对。
   */
  function detect(raw) {
    const own = ownSentences(raw);
    // 动作和条件可能分在前后两句里（评论 888。明天统一发你）
    const spans = own.concat(own.slice(1).map((s, i) => `${own[i].replace(/[。！？!?;.]+$/u, '')},${s}`));
    for (const [kind, rule] of RULES) {
      for (const s of spans) {
        const m = s.match(rule);
        if (m) return { kind, detail: m[0].trim().slice(0, 24) };
      }
    }
    const all = own.join(' ');
    const old = LEGACY_RULES.find(([, ...res]) => res.every((x) => x.test(all)));
    return old ? { kind: old[0], detail: (all.match(old[1]) || [''])[0] } : null;
  }

  const api = { detect, ownText };
  if (isNode) module.exports = api;
  else root.XP = Object.assign(root.XP || {}, { bait: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
