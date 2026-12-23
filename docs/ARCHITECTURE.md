# X Creator OS · 架构说明

## 1. 基线

| 项 | 值 |
|---|---|
| 上游仓库 | https://github.com/mileson/xguru （AGPL-3.0-only） |
| 基准版本 | v0.1.12 |
| 基准 Commit | `500d1f69a46047c90e918ec7aabb0cb0f954c774` |
| Git remote | `upstream` → mileson/xguru，`origin` → 个人 fork |
| 二开分支 | `creator-os` |
| 基线测试 | `npm test` 125/125 通过；`npm run check` 通过（Node v24） |
| 技术栈 | 原生 JavaScript、Chrome Manifest V3、`chrome.storage.local`，无构建步骤、无运行时依赖 |

同步上游的方式：`git fetch upstream && git merge upstream/main`（在 `creator-os` 分支上进行）。新增代码尽量放在独立文件中，对上游文件只做少量、可定位的挂钩修改，以降低合并冲突。

## 2. 运行环境

扩展代码分布在四个运行环境中：

```
┌──────────────────────── x.com 标签页 ────────────────────────┐
│ MAIN world（与 X 页面共享 JS 环境）                            │
│   xct-signer.js   借用 X webpack 运行时生成请求签名             │
│   net-tap.js      包装 fetch/XHR，被动读取响应；按指令重放查询   │
│   grok-client.js  以用户会话调用 Grok 内部接口                   │
│        ▲ │ window.postMessage（无鉴权，见 SECURITY_REVIEW M2）   │
│        │ ▼                                                     │
│ 隔离环境（内容脚本，共享 window.XP 命名空间）                    │
│   core/*.js       纯逻辑模块（可在 Node 中测试）                 │
│   content/view.js 面板 HTML 渲染（纯函数）                       │
│   content/main.js 状态、采集入库、定时器、事件与页内注入          │
│   content/share.js / qr.js  分享海报                            │
│   content/xcos-view.js   战略徽章与详情面板 HTML（新增，纯函数）  │
│   content/creator-os.js  战略徽章、面板与评估流程（新增）         │
└───────────────────────────────────────────────────────────────┘
          │ chrome.runtime.sendMessage
          ▼
┌ 后台 Service Worker：background.js ┐   ┌ 扩展设置页（新增）：src/options/ ┐
│ 点击图标打开 x.com；AI 与 Pro 请求    │   │ 账号战略、内容评估、AI 模型、      │
│ X Creator OS AI 网关（新增，读 Key）  │   │ 数据与隐私、决策记录               │
└──────────────────────────────────────┘   └──────────────────────────────────┘
```

## 3. 现有模块职责

| 文件 | 职责 | 对 X Creator OS 的价值 |
|---|---|---|
| `src/core/parse.js` | 解析数据分析概览、内容列表、收益页文字、Grok 额度 | 复用（复盘阶段） |
| `src/core/estimate.js` | 达标进度、收益单价校准（只用本人发放记录）、爆款榜 | 复用（复盘阶段） |
| `src/core/tz.js` | 时区与自然日计算 | 复用；时区预设补充中南半岛（金边、曼谷、胡志明市、万象、仰光、吉隆坡） |
| `src/core/radar.js` | 从 GraphQL 响应提取推文、爆款分与流速、关键词画像、候选博主发现 | 复用爆款评分；**扩展** `extractTweetFacts`（保留未知值） |
| `src/core/benchmarks.js` | 标杆账号库、近期爆款、风格样本、分身包导入导出 | Phase 3 扩展 |
| `src/core/copilot.js` | 写稿提示词、草稿解析、推文 DOM 定位（`findFeedTweetTargets` 等）、线程上下文 | 复用 DOM 定位与正文提取；`buildDraftPrompt` 接受可选的输出语言 `outputLang` 与方向推荐 `recommend`（X Creator OS 开启时传入），`parseDraftResponse` 多返回 `fits` / `pick` / `pickReason`，单条上限 12000 字（`MAX_DRAFT_LEN`），没有代码块时只按方向标签分稿；回复模式的原帖上下文按推文在页面上的先后取（`targetsInPageOrder`），X 的数据表明是根帖时不带上下文，推文提取多带 `lang` / `originalText` / `sourceLang` |
| `src/core/ai-brain.js` | AI 引擎注册与调度（Grok / Pro / 自定义 API） | **扩展** 网关工具函数（并发、重试、预算、JSON 提取） |
| `src/core/reply-guard.js` | 评论区未回复候选、批量回复提示词 | 保留；代发能力已关闭；X Creator OS 开启时批量提示词用评论原文、回复跟随评论的语言（`followCommentLanguage`） |
| `src/core/store.js` | 按账号分区的上游数据存储与合并 | 保留；X Creator OS 使用独立的键 |
| `src/core/log.js` | 诊断日志（过滤敏感字段） | 复用 |
| `src/content/view.js` | 面板、设置、徽章、弹窗的 HTML | 保留；仅按安全策略隐藏「一键发布」 |
| `src/content/main.js` | 采集入库、同步调度、页内注入、事件处理 | 增加安全策略检查与少量挂钩 |
| `src/content/share.js` | 分享海报、填入编辑器 / 自动发布 | 按安全策略关闭自动点击发布 |
| `src/page/net-tap.js` | 被动采集 + 只读重放 + `CreateTweet` 代发 | 代发以构建常量关闭 |
| `src/background.js` | 打开 x.com、自定义 API 请求、Pro 请求 | 增加 Pro 阻断与新的 AI 网关 |

## 4. 数据流（上游）

1. **被动采集**：X 页面自身发出 GraphQL 请求 → `net-tap.js` 复制响应 → `postMessage` → `main.js`：
   - 数据分析 / 收益 → `parse.js` → `store.update(handle)` → 面板重绘；
   - 时间线 / 搜索 / 用户页 → `radar.extractTimelineTweets` → 热点池、流速徽章缓存、标杆被动归档；
   - 推文详情 / 通知 → `copilot.extractTweetGraphFromJson` → 线程上下文缓存。
2. **主动重放**：`main.js` 定时器发送 `xguru:*-req` → `net-tap.js` 用已捕获的请求模板与当前登录态请求 → 结果回到第 1 步。
3. **页内注入**：`MutationObserver` → `copilot.findFeedTweetTargets` 定位推文头部 → 注入流速徽章和写稿按钮。
4. **AI 调用**：`ai-brain.createBrain` → Grok（MAIN world）/ Pro（后台 → xguru.org）/ 自定义 API（后台 → 用户服务商）。

## 5. 本地存储结构（上游）

| 键 | 内容 |
|---|---|
| `acct:<handle 小写>` | `daily`（每日曝光/认证曝光）、`posts`（近 120 天帖子）、`postSnaps`、`todayTrace`、`ocr`（收益）、`radar`（`items` 为原榜；`extra` 为智能初筛的补充候选，≤120 条）、`radarPrefilter`（智能初筛、时间线标分与折叠的开关，以及兴趣）、`radarFeedback`（「对口 / 不要」反馈，≤300 条）、`benchmarks`、`copilot`、`replyGuard`、`syncTemplates`/`radarTemplates`/`gqlTemplates`（请求模板，含 X 网页公开 Bearer，不含 Cookie）等 |
| `settings` | 全局设置（语言、时区、开关、AI 引擎、Base URL、模型名等） |
| `lastHandle` | 最近识别的账号 |
| `xguruAiKey` | 上游自定义 API Key（明文） |
| `xguruProToken` | 上游 Pro Token |
| `debugLogs` | 诊断日志环形缓冲（最多 200 条，已过滤敏感字段） |

## 6. 安全策略层（Phase 0 新增）

`src/core/safety.js` 维护全局配置 `xcos:config.safety`，加载完成之前按「全部关闭」处理（fail-closed）。上游代码在以下位置调用 `XP.safety.allows(feature)`：

| 位置 | 策略 |
|---|---|
| `main.js` `checkAutoSync` | `autoAnalyticsSync` |
| `main.js` `checkRadarAutoSync` | `autoRadarSync` |
| `main.js` `checkBenchmarkAutoSync` | `autoBenchmarkSync` |
| `main.js` `checkReplyGuardAutoScan` | `autoReplyGuardScan` |
| `main.js` `maybeTriggerAutoPeek` | `copilotAutoPeek` |
| `main.js` `maybeRefreshTopFormula`（非强制） | `autoTopFormula` |
| `main.js` `scheduleAutoCloudSync` / `maybeBootCloudSync` / `loadOfficialPacksCatalog` | `proCloud` |
| `main.js` Grok 调用与额度查询 | `xGrok` |
| `main.js` 「一键发布」处理、`view.js` 按钮、`share.js` 海报发布 | `autoPublishClick` |
| `main.js` `executeBatchReplySend` | 固定禁止 API 代发 |
| `background.js` `xguru:pro-*`、`xguru:packs-preview` | `proCloud`（后台从存储读取，独立判断） |
| `net-tap.js` `CreateTweet` | 构建常量 `ALLOW_API_POSTING = false` |

## 7. X Creator OS 模块（Phase 1 新增）

| 文件 | 运行环境 | 职责 |
|---|---|---|
| `src/core/text-match.js` | 内容脚本 / 设置页 / Node | 简繁与全半角折叠、关键词编译与匹配、语言判断、文本哈希 |
| `src/core/prefilter.js` | 内容脚本 / Node | 热点「智能初筛」（§7.16）：兴趣解析、规则过滤、近似去重、计分、名额分配、补充候选；参数集中在 `CONFIG`；纯函数 |
| `src/content/feed-marks.js` | 内容脚本 / Node | 「智能初筛」的时间线标分（§7.16）：记住主页两条时间线与帖子页的推文（只在内存，≤800 条）、按帖子放标记、点按钮回传反馈 |
| `src/content/feed-fold.js` | 内容脚本 / Node | 「智能初筛」的时间线折叠（§7.16）：判断折不折（`decide`）、收成一行与展开、X 重建帖子时在绘制前折好（`refold`）；记录只在内存 |
| `src/core/radar-learn.js` | 内容脚本 / 后台 / 设置页 / Node | 「智能初筛」的学习排序（§7.16）：反馈记录、取词、贝叶斯词权重、加减分、两台电脑的合并；后台与设置页只用到合并；纯函数 |
| `src/core/strategy.js` | 内容脚本 / 设置页 / Node | 战略 Schema、五个阶段、觀筑先生预设、校验、版本号、导入导出、提示词摘要 |
| `src/core/content-judge.js` | 内容脚本 / 设置页 / Node | L0 初筛、评估提示词、AI 输出校验、本地约束与最终评分、缓存键；手动转交的提示词合成与回复解析（`buildRelayPrompt` / `parseRelayReply`） |
| `src/core/decision-log.js` | 内容脚本 / 设置页 / Node | 评估缓存、决策记录、已处理状态、导出（JSON / CSV）与脱敏 |
| `src/core/xcos-store.js` | 内容脚本 / 设置页 | `chrome.storage.local` 适配与按键串行写入；备份与清除（备份里的上游设置由 `xcos-upstream.js` 取出） |
| `src/core/xcos-drafts.js` | 内容脚本 / Node | 写稿草稿自动保存（§7.11）：存什么、读出校验、保留期与份数上限、接回规则、列表内容；存储读写 |
| `src/core/xcos-voices.js` | 内容脚本 / 设置页 / Node | 写作分身（§7.14）：排列顺序、使用次数、输入时从分身库匹配 |
| `src/content/xcos-quote.js` | 内容脚本 / Node | 「引用短评」直接引用原推（§7.12）：判断哪些草稿要引用、找原推的转推按钮与菜单里的「引用」、确认引用卡片 |
| `src/core/xcos-upstream.js` | 设置页 / Node | 全量备份里的上游设置（§7.9）：带哪些、不带哪些及原因、导入校验、变化列表、合并对标账号与黑名单 |
| `src/core/xcos-sync-items.js` | 后台 / 设置页 / Node | 云端同步（§7.15）：哪些内容同步、怎么拆成小项与写回、两边都改过时怎么合、内容指纹、给人看的名称；纯函数 |
| `src/core/xcos-sync.js` | 后台 / 设置页 / Node | 云端同步（§7.15）：连接码、密钥派生与加密、请求与错误说明、同步过程（扫描 → 读取 → 送出） |
| `src/options/sync-panel.js` | 设置页 | 「云端同步」一栏：生成与填写连接码、选择以哪边为准、状态、API Key 开关、历史版本 |
| `sync-server/` | 自己的服务器 | 同步服务（NestJS + PostgreSQL），单独安装，不随扩展打包；说明见 `sync-server/README.md` |
| `src/core/xcos-draft.js` | 内容脚本 / Node | 写稿、爆款拆解、评论区巡检、风格卡与爆款公式通道（Phase 2 先行项）：引擎选择、生成前的发送范围说明、写稿 / 拆解 / 巡检 / 风格卡 / 爆款公式消息（系统规则 + 账号战略摘要 + 上游提示词原文；风格卡不带战略）、推文事实转写稿素材、原创角度转写稿方式、各类输出上限（`maxTokensFor`：写稿与续写 16000 token，即 `LONG_DRAFT_TOKENS`，单条草稿最长 12000 字；拆解、风格卡、爆款公式 2000；批量巡检 3000）、写作输出语言（`outputLanguage` / `promptLanguage`：跟随原推，没有原推时按账号主要语言）；纯函数 |
| `src/core/xcos-coarse.js` | 内容脚本 / Node | 粗鄙流（Coarse Satire，`coarse_satire`）写作风格（Phase 2 先行项，规范见 [COARSE_SATIRE_SPEC.md](COARSE_SATIRE_SPEC.md)）：原创版 / 回复版提示词与示例（逐字取自规范原样发送；V3.2 起不带入账号的个人特征，不收账号名称、Handle 或账号战略，所有账号得到相同的消息）、选项与请求规范化（V3.1 起没有风格选项与题材适配判断：选了就直接起草，指定强度照写）、消息构建（素材 JSON 编码后放在 `<source_content>` 中）、结构化结果校验、结果转草稿卡片（多版本带每版的「适合」与推荐的那版）、采用记录的风格信息、发送范围说明、风格卡片与图标（`icons/tpl-coarse_satire.png`）；只经 X Creator OS 网关；纯函数 |
| `src/core/radar.js`（扩展） | 内容脚本 / Node | `extractTweetFacts / extractTimelineFacts`：缺失字段保留 `null` |
| `src/core/chatgpt-plan.js` | 后台 / 设置页 / Node | Sign in with ChatGPT：PKCE、授权网址、回调校验、换取 / 刷新 / 吊销令牌、ID 令牌验签（WebCrypto）、模型列表解析、`/v1/responses` 流式调用与错误映射；不读写存储 |
| `src/core/ai-brain.js`（扩展） | 后台 / 内容脚本 / Node | `runChatCompletion`（超时与可选的总时限 `totalTimeoutMs`、取消、重试、JSON 模式回退、参数自动调整与手动指定、推理强度、服务商输出上限更低时按报错调低 `allowedOutputFrom`）、并发闸门、每日预算 |
| `src/background.js`（扩展） | 后台 | `xcos:ai-chat` / `xcos:ai-status` / `xcos:ai-abort` 网关，`xcos:ai-models` / `xcos:ai-compat-reset`（仅设置页）；ChatGPT 登录、令牌保存与刷新、登录标签页回调网址读取 |
| `src/content/xcos-view.js` | 内容脚本 / Node | 徽章模型与面板 HTML，全部转义 |
| `src/core/growth.js` | 内容脚本 / 后台 / Node | 续写与回看（[GROWTH_ENGINE.md](GROWTH_ENGINE.md)）：帖子链接解析、归属核对、写操作 `applyOp`、状态规范化、可比较性、确认候选、AI 协助提示词；纯函数 |
| `src/content/growth-view.js` | 内容脚本 / Node | 「近期我的爆款」的「续写」按钮与列表下方入口；写稿面板的续篇主页 / 写稿 / 确认 / 回看视图 HTML，全部转义 |
| `src/content/sequel.js` | 内容脚本 / Node | 续写面板的状态与操作（打开、输入、AI 协助、填入、确认、解除、账号切换、其他标签页写入后的同步）；写入只经后台 `xcos:growth-op` |
| `src/core/xcos-pack.js` | 设置页 / Node | 账号包与导入（§7.9）：生成账号包（`xcos.account.v1`）；解析账号包、全量备份、旧版决策记录导出与战略导出；逐条校验导入记录（不合格的跳过并计数，链接只留 https 的 x.com / twitter.com）；合并评估缓存、决策记录与已处理状态（不删本机记录）；比较战略；应用设置的恢复计划；纯函数 |
| `src/core/xcos-velocity.js` | 内容脚本 / Node | 观测区间流速（§7.10）：记录同一条推文在本页先后读到的公开浏览数（1 分钟内合并、变小或迟到的读数不记、最多 8 次），取最新读数与至少相隔 5 分钟的最近一次读数算每小时增量，并与发布以来的平均流速对比；纯函数 |
| `src/core/xcos-author.js` | 内容脚本 / Node | 作者底细（§7.10）：从接口响应中找出用户对象（新旧两种字段），整理为粉丝 / 关注数、注册时间、关注关系、认证类型、模仿 / 评论 / 粉丝账号标签、受保护、自填地区、网站、简介、职业分类、所属机构；缺失字段不猜；生成面板的行；纯函数 |
| `src/core/xcos-markdown.js` | 内容脚本 / Node | 复制为 Markdown / 导出 .md（§7.10）：推文事实 → 带文件头的 Markdown（正文行首转义、图片与视频封面、被引用的推文）；X 文章阅读视图的正文 DOM → Markdown（只读基本的 DOM 属性）；纯函数 |
| `src/core/xcos-reply-parent.js` | 内容脚本 / Node | 通知页被回复的原帖（§7.10）：按回复的 `inReplyToStatusId` 在本页推文事实或本账号已同步的帖子里找原帖，整理为作者、链接、文字（去 t.co、最多 280 字）、文章与媒体标记；找不到返回 null；纯函数 |
| `src/content/creator-os.js` | 内容脚本 | 推文事实缓存、观测区间流速的读数与作者资料（只在内存）、「保存为素材」的 Markdown 与下载链接、通知页被回复的原帖、徽章注入、面板交互、评估流程（API / ChatGPT 账号 / 手动转交）、决策记录；写稿通道（`aiGenerate`）、粗鄙流（`coarseGenerate`）与「用这个角度写稿」 |
| `src/options/*` | 扩展设置页 | 账号战略、内容评估、AI 模型、数据与隐私、决策记录；账号包导出、导入预览与合并 |

战略引擎的规则见 [STRATEGY_ENGINE.md](STRATEGY_ENGINE.md)。

### 7.1 数据流

```
X 页面自身的 GraphQL 响应 ──net-tap.js──▶ main.js ingestTimeline / ingestTweetContextCapture
                                              │ xcosCall('ingestJson', json)
                                              ▼
                              creator-os.js  radar.extractTimelineFacts → 推文事实缓存（≤1500 条）
                                              │
main.js injectFeedDecorations ─xcosCall('decorate', targets)─▶ 每条推文：L0 localScreen → 徽章
                                              │ 用户点击徽章 → 详情面板（Shadow DOM，closed）
                                              │ 用户点击「分析价值」
                                              ▼
            buildEvaluationMessages ──chrome.runtime.sendMessage('xcos:ai-chat')──▶ background.js
                                                                                      │ 检查开关、配置、域名授权、预算
                                                                                      │ 读取 xcos:aiKey，调用 /chat/completions
            parseAiOutput → finalizeEvaluation ◀──────────── 文本结果（不含 Key）──────┘
                                              │
                                              ▼
                       decision-log.putEvaluation → xcos:data:<handle>；徽章与面板更新
                                              │ 用户手动选择 / 反馈
                                              ▼
                                   decision-log.addDecision（不触发任何 X 操作）
```

没有 GraphQL 数据时（例如页面直接渲染的推文），`creator-os.js` 用 `copilot.extractTweetFromContainer` 与 `radar.extractDomTweetMetrics` 从 DOM 提取，缺失计数记为未知。

### 7.2 与上游的挂钩（`main.js`）

| 位置 | 调用 |
|---|---|
| 识别到当前账号（`handle = h` 之后） | `xcosCall('setHandle', h)` |
| `ingestTimeline`、`ingestTweetContextCapture` | `xcosCall('ingestJson', json)` |
| `injectFeedDecorations` | 开始时询问 `wantsTargets`；结束时 `xcosCall('decorate', targets)` |
| `handleRouteChange` | `xcosCall('onRouteChange', pathname)` |
| 创建 `sharedAiBrain` 之后 | `registerProvider('xcos', …)`：`generate` 调用 `xcosCall('aiGenerate', prompt)` |
| `generateCopilotDraft`、`generateCopilotBreakdown`、`runReplyGuardScan`、`regenerateOneReplyGuardCard` | `callCopilotAi`：`xcosDraft.currentEngine` 为 `xcos` 时以 `providerId: 'xcos'` 调用（拆解带 `xcosKind: 'breakdown'`，批量巡检带 `xcosKind: 'replyGuard'`），否则与原来相同 |
| `checkReplyGuardAutoScan`、`rg-settings-scan` | 引擎为 `xcos` 时不自动巡检；本页第一次从巡检设置点「立即巡检」时只打开召唤页 |
| `extractStyleCardForBenchmark`、`copilot-style-card-open`、`rg-style-card-open` | 风格卡经 `callCopilotAi(prompt, { xcosKind: 'styleCard' })`；X Creator OS 开启时，写作分身旁的「提炼风格卡」就地展开风格卡（`toggleVoiceStyleCard`，§7.14），引擎为 `xcos` 时只展开、不提炼（`styleCardNeedsDisclosure`） |
| `maybeRefreshTopFormula`、`refresh-formula`、`formula-start` | 爆款公式经 `callCopilotAi(prompt, { xcosKind: 'topFormula' })`；引擎为 `xcos` 时不自动解读（`formulaUsesXcos`），点刷新只显示确认说明，点「开始解读」才生成；结果 `provider` 记为 `xcos` |
| `openBreakdownForSource` | 用 X Creator OS 引擎且没有缓存时设 `awaitStart`，不立即生成；`copilot-breakdown-start` 开始 |
| `generateCopilotDraft`（开头）、`copilot-tpl`、`coarse-*` 操作、`copilot-fill` | 写稿风格为粗鄙流时转给 `generateCoarseDraft` → `xcosCall('coarseGenerate', req)`；粗鄙流不保存为默认风格；填入时 `recordAdoptedDraft` 附带 `styleMeta` |
| `generateCopilotDraft`、`regenerateOneReplyGuardCard`、`runReplyGuardScan`、`generateCoarseDraft`、`renderCopilotPortal` | X Creator OS 开启时 `writingLanguageFor` → `xcosDraft.outputLanguage`（账号主要语言来自 `xcosCall('writingLanguage')`）：写稿与单条重写传 `outputLang`，批量巡检传 `followCommentLanguage`，粗鄙流「跟随原推」时请求带 `outputLang`，面板显示输出语言标签 |
| `generateCopilotDraft`、`applyCoarseResult`、`cacheCurrentCopilotDraft` / `tryRestoreCachedDraft`、`copilot-pick` / `focusin`、`renderCopilotPortal` | 写稿方向推荐：X Creator OS 开启时 `buildDraftPrompt` 带 `recommend`，结果存为 `cp.rec`（`copilotRecFrom`）；生成完 `applyCopilotPick` 切到推荐的那条（`userPicked` / `userEdited` 时不切），`revealCopilotPick` 滚进可见范围；缓存与粗鄙流快照带上 `rec` |
| 写稿失败的按钮、XGuru 设置的引擎卡片 | `xcos-open-options` → `xcosCall('openOptions')`；切换引擎卡片时显示或隐藏 X Creator OS 说明 |
| `openCopilotForSource` / `ensureReplyThreadContext` | 新选项 `noContextFetch`：为真时只用页面与已捕获的数据补全原帖上下文，不重放 `TweetDetail` |
| `setHandle`、`handleCopilotInput`、写稿面板的 `keydown` 与点击处理、`renderCopilotPortal` | 续写与回看：`sequelCall('onHandle', h)`；带 `data-seq-field` 的输入转给 `onInput` / `onKey`；`seq-` 开头的操作转给 `onAction`；输入框 `cp-seq-inp` 有焦点时不重绘主区。`view.js` 的 `renderCopilotParts` 在 `cp.mode === 'sequel'` 时交给 `growthView.renderSequelParts`，`renderTop` 在功能开启时给每行加「续写」、列表下方加入口（关闭时输出与原来相同） |
| `openCopilotForSource`、`generateCopilotDraft` / `generateCoarseDraft` 完成时、`handleCopilotInput`、`selectCopilotDraft`、`copilot-fill`、`setHandle`、`storage.onChanged`、`pagehide` | 草稿自动保存（§7.11）：X Creator OS 开启时保存与接回；`copilot-drafts-toggle` / `copilot-draft-open` / `copilot-draft-del` / `copilot-draft-fresh` 四个操作 |
| `copilot-fill` / `copilot-publish`、`share.js` 的 `fillComposerText` | 引用短评（§7.12）：X Creator OS 开启时传入 `openQuote`，发帖框由 `xcosQuote.openQuoteComposer` 打开 |

`xcosCall` 捕获异常并写诊断日志，X Creator OS 出错不会影响上游功能。反方向，`main.js` 暴露 `XP.xcosHost = { requestScan, getHandle, openDraft, getOwnPost }`（`getOwnPost` 只读本账号已同步的帖子，返回副本），以及续写用的 `XP.sequelHost = { getHandle, getAcct, getUi, render, lang, callAi, outputLang, fill }`（`fill` 只填入、不发布；`sequelCall` 同样捕获异常）。

### 7.3 后台消息

| 消息 | 发送方 | 说明 |
|---|---|---|
| `xcos:ai-chat` | 内容脚本、设置页 | 依次检查：X Creator OS 开关 → AI 开关 → Base URL 与模型 → 消息格式（仅 system / user，≤6 条，≤24000 字）→ 域名授权 → 每日预算；通过后经并发闸门调用。`json: false` 时不用 JSON 模式（写稿）；`maxTokens` 只在 API 方式下生效（≤16000）。`maxTokens` 超过 4000（写稿、续写）时单次时限放宽到 270 秒、包括重试在内总共 ≤280 秒（Chrome 会结束处理单个事件超过 5 分钟的扩展后台），超时的返回带 `longOutput: true`；其余按设置页的单次超时 |
| `xcos:ai-status` | 内容脚本、设置页 | 返回开关、是否已配置、是否已保存 Key（布尔值）、域名是否授权、模型、Base URL 的 origin、今日用量、当前 API 源 + 模型已记住的参数调整与服务商默认值 |
| `xcos:ai-abort` | 内容脚本 | 取消进行中的请求 |
| `xcos:ai-models` | 仅设置页 | 依次检查 X Creator OS 开关 → AI 开关 → Base URL → 域名授权，然后 `GET {Base URL}/models`（只带 Key，超时 ≤30 秒），返回去重、按创建时间排序的模型 id（≤500 个）；不计入每日预算 |
| `xcos:ai-compat-reset` | 仅设置页 | 删除当前 API 源 + 模型在 `xcos:aiCompat` 中的记录 |
| `xcos:chatgpt-signin` | 仅设置页 | 要求 ChatGPT 账号模式与三个可选权限；生成 PKCE / state / nonce（存会话存储），在新标签页打开授权页 |
| `xcos:chatgpt-finish` | 仅设置页 | 用户粘贴的回调网址（读不到登录标签页时的备用方式），处理同下 |
| `xcos:chatgpt-cancel` | 仅设置页 | 放弃进行中的登录 |
| `xcos:chatgpt-signout` | 仅设置页 | 吊销刷新令牌（会话中的与「记住登录」保存的；网络或服务端错误时各最多 3 次），清除内存与本机保存的令牌；`forget: true` 时同时忘记账号注册，保留本机标识（未登录时也可用，即设置页的「重新注册应用」） |
| `xcos:chatgpt-remember` | 仅设置页 | 设置页保存「记住登录」开关后调用：开关打开且已登录时把当前续期令牌写入 `xcos:chatgptSaved`，关闭时立即删除 |
| `xcos:chatgpt-ack-welcome` | 仅设置页 | 记录已看过「You’re using your ChatGPT plan」提示 |
| `xcos:open-options` | 内容脚本 | 打开扩展设置页；`section` 指定打开哪一栏 |
| `xcos:sync-kick` | 内容脚本、设置页 | 叫后台看看其他电脑有没有新内容；没有连接时什么都不做。不带参数，也不返回内容 |
| `xcos:sync` | 仅设置页 | 云端同步的操作 `op`：`connect`、`now`、`disconnect`、`keys`（API Key 同步开关）、`code`（取回连接码）、`history`、`restore` |
| `xcos:growth-op` | 内容脚本、设置页 | 续写与回看的唯一写入入口：检查账号名与功能开关（关闭时只接受 `clear` 与 `merge`），按存储键排队，读 `xcos:growth:<handle>` 与 `acct:<handle>.posts` 核对帖子归属后执行 `growth.applyOp`，有变化才写入；返回 `{ ok, code, changed, state, counts }`。`merge`（导入，不核对帖子归属，见 §7.9）只接受本扩展页面 |

调用方式为「ChatGPT 账号」时：`xcos:ai-chat` 依次检查已登录（内存中有令牌，或打开了「记住登录」且本机保存了续期令牌）、已授权订阅额度（`chatgpt.tokens.use.direct`）、本次会话未被判定为不符合条件、已选模型、已授权 api.openai.com 与每日预算，然后用 `chatgpt-plan.runResponses` 调用 `POST https://api.openai.com/v1/responses`（Bearer 访问令牌，快过期时先刷新，401 时强制刷新一次再试；内存中没有令牌时用本机保存的续期令牌换取），返回 `channel: 'chatgpt'`；额度用完时返回 `chatgpt_usage_limit` 与 `manageUsageUrl`。`xcos:ai-models` 改为 `GET https://api.openai.com/v1/models`。`xcos:ai-status` 增加 `chatgpt` 对象（是否登录、是否只是记住的登录（`restorable`，查询状态不发网络请求）、「记住登录」开关、是否授权订阅额度、令牌到期时间、是否有进行中的登录、最近错误、所选模型、权限），邮箱只返回给设置页。

登录回调：设置页注册 `chrome.tabs.onUpdated`，读到 `http://127.0.0.1:<端口>/auth/callback?…` 时把网址与标签页 id 用 `xcos:chatgpt-finish` 交给后台（扩展只有该地址的主机权限，读不到其他标签页的网址）。后台不监听标签页事件：Chrome 的 `tabs.onUpdated` 不支持网址过滤，放在后台会让后台随用户的每次浏览被唤醒。后台只处理端口与路径都和进行中的登录一致的网址，依次核对 state → iss / error → `client_id` → 换取令牌 → 获取 JWKS 并验证 ID 令牌 → 核对账号 → 保存，然后关闭登录标签页。与本次登录无关的网址、state 不符的网址不影响进行中的登录。

调用方式为「手动转交」时，`xcos:ai-chat` 与 `xcos:ai-models` 一律返回 `manual_mode`，不发请求；`xcos:ai-status` 返回 `mode` 与 `relayModelLabel`。手动转交的复制、粘贴与解析都在内容脚本内完成，不经过后台。

后台只接受本扩展发出的消息，且来源必须是 x.com 页面或本扩展页面；`xcos:ai-models`、`xcos:ai-compat-reset`、`xcos:sync` 与所有 `xcos:chatgpt-*` 消息只接受本扩展页面。

### 7.4 新增存储键

| 键 | 写入方 | 内容 |
|---|---|---|
| `xcos:config` | 设置页 | Phase 0 安全策略、X Creator OS 开关、AI 设置（不含 Key；含调用方式 `mode`（`api` / `chatgpt` / `manual`）、ChatGPT 账号模式的模型 `chatgptModel` 与「记住登录」开关 `chatgptRemember`（默认关闭）、手动转交记录的模型名 `relayModelLabel`、高级请求参数 `tokenParam`、`reasoningHeadroom`、`temperatureMode`、`reasoningEffort`） |
| `xcos:strategy:<handle 小写>` | 设置页、面板「导入预设」 | 账号战略 |
| `xcos:data:<handle 小写>` | 内容脚本、设置页 | 评估缓存（≤600）、决策记录（≤3000）、已处理状态；`displayHandle` 记录账号的原始大小写 |
| `xcos:usage` | 后台 | 当日请求次数（含重试）、失败次数、token 用量；跨日自动归零 |
| `xcos:aiCompat` | 后台 | 按「API 源 + 模型」自动记住的请求参数调整（`max_completion_tokens`、省略温度、关闭 JSON 模式、去掉推理预留额度、服务商允许的最大输出 `maxOutput`），最多 20 条；用户在设置页手动指定的项不写入；不含 Key |
| `xcos:aiKey` | 设置页（只写） | API Key；只有后台读取 |
| `xcos:chatgpt` | 后台 | ChatGPT 账号注册信息：本机标识（`urn:uuid:`）、签发的 `client_id`、账号 `sub`、邮箱及是否已验证、是否授权订阅额度、是否已看过欢迎提示；**不含任何令牌**；不进备份 |
| `xcos:chatgptTokens`（**会话存储**） | 后台 | 访问令牌、刷新令牌、ID 令牌、到期时间、授权范围；只在内存，关闭浏览器、重新加载或更新扩展时清除；x.com 页面的内容脚本读不到（会话存储默认只对扩展自身页面开放） |
| `xcos:chatgptPending`（**会话存储**） | 后台 | 进行中的登录：state、nonce、PKCE verifier、回调地址、登录标签页 id；15 分钟后失效 |
| `xcos:chatgptState`（**会话存储**） | 后台 | 最近一次登录或调用错误、账号是否被判定为不符合条件 |
| `xcos:chatgptSaved` | 后台 | 只在用户打开「记住登录」（`ai.chatgptRemember`，默认关闭）后存在：续期令牌、`client_id`、账号 `sub`、授权范围、保存时间；**不含访问令牌与 ID 令牌**；浏览器重启或扩展重载后用它换取新的访问令牌；刷新令牌轮换时覆盖；关闭开关、退出登录、换用其他账号、续期被拒时删除；不进备份与导出 |
| `xcos:onboardDismissed` | 内容脚本（`main.js`） | 上游首次引导弹窗的关闭时间；存在时不再弹出（所有账号通用） |
| `xcos:growth:<handle 小写>` | 后台（`xcos:growth-op`） | 续写与回看：已确认的关联（按续篇 ID）与草稿；不含评论、素材与 AI 回复；进备份，随「清除评估、决策、续写与草稿」删除。结构见 [GROWTH_ENGINE.md](GROWTH_ENGINE.md) §4 |
| `xcos:draft:<handle 小写>:<id>` | 内容脚本（`main.js`） | 自动保存的写稿草稿，一份一个键：各方向正文、所选参数、切换过的版本、参考推文的公开内容；不含账号战略与提示词。保留 7 天，每个账号最多 20 份；不进备份，随「清除评估、决策、续写与草稿」删除（§7.11） |
| `xcos:sync` | 后台 | 云端同步的连接与状态：服务地址、设备标识与名称、上次同步时间、待送出的项数、错误说明；不含密钥。存在就表示已连接 |
| `xcos:syncSecret` | 后台 | 连接码里的密钥。能读写云端的全部内容，不进备份与同步，断开时删除 |
| `xcos:syncState` | 后台 | 每一项上次同步时的指纹与版本号、本机改过还没送出的项与改动时间；不含内容 |

上游面板的「清空数据」（`store.clearAll`）只删除不以 `xcos:` 开头的键，上表中的数据全部保留；它们由扩展设置页导出、导入或清除（§7.9）。

应用级与账号级：`xcos:config`（AI 模型、X Creator OS 与续写开关、上游高风险功能开关）所有账号共用；`xcos:strategy:*`、`xcos:data:*`、`xcos:growth:*` 按账号分开，一起进账号包。

### 7.5 内容脚本加载顺序

`manifest.json` 中 x.com 隔离环境脚本的顺序：上游 core 模块（… `ai-brain.js`）→ `text-match.js` → `strategy.js` → `content-judge.js` → `decision-log.js` → `xcos-store.js` → `xcos-draft.js` → `xcos-coarse.js` → `xcos-drafts.js` → `xcos-voices.js` → `growth.js` → `xcos-velocity.js` → `xcos-author.js` → `xcos-markdown.js` → `xcos-reply-parent.js` → `reply-guard.js` → `radar-learn.js` → `prefilter.js` → `store.js` → `log.js` → `styles.js` → `view.js` → `feed-marks.js` → `feed-fold.js` → `xcos-view.js` → `growth-view.js` → `sequel.js` → `qr.js` → `share.js` → `main.js` → `creator-os.js`。`sequel.js` 在第一次被调用时才读取 `XP.sequelHost`，因此可以先于 `main.js` 加载。`creator-os.js` 最后加载，此时 `main.js` 已设置好 `XP.xcosHost`。

### 7.6 帮我写稿、爆款拆解、评论区巡检、风格卡与爆款公式（Phase 2 先行项）

上游写稿小精灵、爆款拆解、评论区巡检、风格卡提取与爆款公式解读的生成经过 `ai-brain.createBrain` 的引擎注册表。X Creator OS 不改上游的结果解析；提示词只在写稿与巡检时按输出语言调整（见本节末「写作输出语言」）。上游选中的引擎被安全策略关闭时，X Creator OS 换一个引擎（下图以写稿为例）：

```
用户点「帮我写稿 / 帮我评价」（信息流按钮）或详情面板「用这个角度写稿」（xcosHost.openDraft）
        │ 只打开写稿面板；view.js 在生成按钮旁显示引擎与发送范围（xcosDraft.sendScopeText；默认折叠为一行，点开显示）
        │ 用户点「开始写稿 / 换个角度」
        ▼
main.js generateCopilotDraft → copilot.buildDraftPrompt（上游；X Creator OS 开启时带 outputLang）→ callCopilotAi
        │ xcosDraft.currentEngine(settings, safety)
        │   自定义 API / 已开启的 Grok、Pro → 上游引擎（与原来相同）
        │   被关闭的 Grok、Pro + X Creator OS 已开启 → providerId 'xcos'
        ▼
sharedAiBrain 'xcos' 引擎 → xcosCall('aiGenerate', prompt) → creator-os.js
        │ 检查 X Creator OS 开关、AI 就绪状态；手动转交模式直接返回说明
        │ xcosDraft.buildMessages：system = 写作规则 + 账号战略摘要；user = 上游提示词原文
        ▼
chrome.runtime.sendMessage('xcos:ai-chat', { json: false, maxTokens: 2000 }) → background.js（与评估相同的检查、预算与调用方式）
        │ 文本结果
        ▼
copilot.parseDraftResponse（上游；X Creator OS 改了单条上限与没有代码块时的分稿规则，见 CHANGELOG）→ 草稿卡片；用户点「填入」才写进 X 编辑器
```

爆款拆解走同一条路：流速徽章「拆解这条」→ `openBreakdownForSource`（X Creator OS 引擎时先显示引擎与发送范围，等用户点「开始拆解」）→ `generateCopilotBreakdown` → `copilot.buildBreakdownPrompt`（上游，不变）→ `callCopilotAi(prompt, { xcosKind: 'breakdown' })` → `buildMessages(…, { kind: 'breakdown' })`（拆解规则：只分析推文本身，只有复用切入结合战略）→ `copilot.parseBreakdownResponse`（上游，不变）。

评论区巡检：召唤页（`view.js` 显示 `sendScopeText(eng, 'replyGuard', { windowHours, batchLimit })`）→ 用户点「立即召唤精灵」→ `runReplyGuardScan({ trigger: 'manual' })`：先经 `net-tap.js` 请求提及 / 通知与候选评论的帖子详情（上游，不变）→ `reply-guard.buildBatchReplyPrompt`（上游，不变）→ `callCopilotAi(prompt, { xcosKind: 'replyGuard' })` → `buildMessages(…, { kind: 'replyGuard' })`（回复原则、risk 只依据评论内容）→ `xcos:ai-chat`（`maxTokens: 3000`）→ `reply-guard.parseBatchReplyResponse`（上游，不变）→ 卡片。单条「重写」用 `copilot.buildDraftPrompt` 与写稿规则。`API_POSTING_ENABLED = false`，卡片不会被发出。

风格卡提取：对标详情页（`view.js` 在风格卡下方显示 `sendScopeText(eng, 'styleCard', { handle, hasPosts, redo })`；写稿面板与巡检设置里就地展开同一块内容，见 §7.14）→ 用户点「提炼风格卡 / 重新提炼」→ `extractStyleCardForBenchmark`：本地没有推文时先 `fetchBenchmarkOne`（上游，不变）→ `benchmarks.extractBenchmarkVoiceSamples` + `copilot.buildStyleCardPrompt`（上游，不变）→ `callCopilotAi(prompt, { xcosKind: 'styleCard' })` → `buildMessages(…, { kind: 'styleCard' })`（不带账号战略；只总结写法、不照搬、不推测作者）→ `xcos:ai-chat`（`maxTokens: 2000`）→ `copilot.parseStyleCardResponse`（上游，不变）→ `benchmarks.saveBenchmarkStyleCard` 存到本地账号数据。

爆款公式解读：「我的」面板的公式卡片，点刷新（`refresh-formula`）→ X Creator OS 引擎时卡片内显示 `sendScopeText(eng, 'topFormula', { count, rangeDays, article })` 与「取消 / 开始解读」→ 用户点「开始解读」（`formula-start`）→ `maybeRefreshTopFormula({ force: true })` → `copilot.buildTopFormulaPrompt`（上游，不变）→ `callCopilotAi(prompt, { xcosKind: 'topFormula' })` → `buildMessages(…, { kind: 'topFormula' })`（公式只依据数据、选题贴合战略）→ `xcos:ai-chat`（`maxTokens: 2000`）→ `copilot.parseTopFormulaResponse`（上游，不变）→ `store.saveTopFormula`（`provider: 'xcos'`）。自动解读（`autoTopFormula`）在引擎为 `xcos` 时直接返回。

上游所有 AI 调用都经过 `callCopilotAi`；`callAiProvider` 只在其中使用。

写作输出语言（使用反馈；X Creator OS 开启时，与用的是哪个引擎无关）：

```
写稿面板的原推（原创为参考推文，回复为要回复的推文或评论；自由写作没有）
        │ xcosDraft.sourceLanguage：原文（页面显示 X 翻译时改用缓存原文）→ text-match.detectLanguage + X 的 lang 标注
        │ xcosDraft.outputLanguage：有原推 → 原推语言；没有 → 账号主要语言（creatorOs.writingLanguage）→ 界面语言；中文按账号繁简
        ▼
xcosDraft.promptLanguage → buildDraftPrompt({ outputLang })：候选语言、原文素材、【输出语言与表达】一节
buildMessages(kind 'draft' / 'replyGuard')：系统规则第 6 条（语言与赛道圈内的地道说法；写稿关了「专业视角」时为话题所在的圈子）
批量巡检：buildBatchReplyPrompt({ followCommentLanguage: true })：评论原文，回复跟随评论语言
粗鄙流：语言「跟随原推」（默认）时 req.outputLang → 用户消息的【语言】
面板：outputLanguageChoices → 小精灵设定上方的「语言」一行（默认「跟随原推 · 语言」，可选繁體 / 简体 / English，只对这次面板有效）
        │ 选了语言：applyLangPick → { from: 'pick' }，【输出语言与表达】写明「创作者在面板上选定」；cp.generatedLangPick，缓存键末尾加 |l:语言
        │ 粗鄙流不用这一行，它的「跟随原推」显示默认项的文字
```

写稿方向推荐（使用反馈；X Creator OS 开启时，与用的是哪个引擎无关；只是建议，不是流量预测）：

```
generateCopilotDraft：recOn = xcosWritingOn()
        │ buildDraftPrompt({ recommend: recOn })：提示词最后追加一节（在输出格式与小精灵设定之后）——
        │   每条 ANGLE 下一行 FIT: <适合什么情况>；最后一行 PICK: <序号> | <理由>；
        │   依据按本次实际有的条件列出（原推 / 评论、选题、思路方向、写法模板、小精灵设定、写作分身）；不预测流量、不打分
        ▼
parseDraftResponse → fits / pick（按模型输出的第几条换算成去重后的下标，对不上为 -1）/ pickReason
        │ copilotRecFrom → cp.rec；流式中也更新（pick 通常要到最后才有）
        ▼
完成：applyCopilotPick（用户点选、点进或修改过就不切）→ draftIdx = pick；revealCopilotPick 只滚卡片列表
面板：view.js 卡片头「推荐」，卡片内「推荐理由」「适合」（各最多两行，悬停看全文）
粗鄙流多版本：用户消息【版本说明与推荐】+ OUTPUT_SPEC 的 variants[].fit / recommendedVariant / recommendReason
        → parseResult（不合法时不推荐，不拒绝结果）→ draftsFromResult 的 fits / pick / pickReason → 同一套 cp.rec
评论区巡检的单条重写只取一条，不带 recommend
```

「专业视角」开关（使用反馈：回一条和账号赛道无关的推文，也被写进账号的职业；只在经 X Creator OS 引擎写稿、已配置战略、不是粗鄙流时显示）：

```
打开面板：cp.expertise = null（跟随默认）
        │ copilotExpertise(cp)：xcosCall('expertiseDefault', copilotLangSource(cp))
        │   creator-os：content-judge.localScreen（与推文旁的初筛相同）→ xcosDraft.expertiseDefault
        │   命中核心或延伸赛道 → 开；未命中 → 关；没有参考推文（自由写作）、从爆款拆解进入（{ topic: true }）→ 开
        │ xcosDraft.expertiseView(def, cp.expertise) → cp.expertiseView { on, auto, label, title }
        ▼
面板：小精灵设定右侧「专业视角：开 / 关」（点一下切换，只对这次面板有效，不保存）；已生成过时提示重新生成
生成：cp.generatedExpertise = on
        │ 关：promptLanguage(…, { expertise: false })——地道说法贴近话题所在圈子
        │     callCopilotAi({ xcosExpertise: false }) → creator-os aiGenerate → buildMessages({ expertise: false })：
        │     【账号战略】只给内容原则（strategy.summarizeForPrompt(st, { expertise: false })：排除领域、回复 / 原创原则、
        │     创作风格、语言），第 5 条改为「按话题本身写，不提账号的职业、背景、赛道或从业经历」，第 6 条贴近话题所在圈子
        │ 开或没有开关：与原来逐字相同
缓存：buildDraftCacheKey({ expertise: false }) 末尾加 |x:off；发送范围说明随开关
续写「请 AI 协助」：同样的开关（发送内容下方，按原帖初筛），sequelHost.expertise() → xcosKind 'sequel' 带上 xcosExpertise
评论区巡检（不加开关，逐条自动）：rgExpertiseFor(c)——原帖与评论一起做 localScreen
        │ 批量：buildBatchReplyPrompt({ expertiseLabels: true }) 每条标 Expertise: on / off；
        │       全部 off → buildMessages({ expertise: false })，部分 off → { expertise: 'mixed' }（第 5、6 条按标注），全部 on → 原样
        │ 单条重写：该评论 off 时与写稿关开关相同
拆解、爆款公式、风格卡不受影响
```

### 7.7 粗鄙流（Phase 2 先行项）

粗鄙流是写稿面板里的一个写作风格（`xcos-coarse.js`，规范见 [COARSE_SATIRE_SPEC.md](COARSE_SATIRE_SPEC.md)）。它不经过上游的提示词与 AI 大脑，也不看上游选的引擎，只走 X Creator OS 网关，结果是结构化 JSON：

```
写稿面板选「粗鄙流」卡片（copilot-tpl；不保存为默认风格）
        │ view.js 显示选项条与发送范围（xcosCoarse.sendScopeText）；改选项（coarse-opt）不调用
        │ 用户点「开始写稿 / 分析角度 / 换个角度 / 重新生成」、「用这个角度写」或迭代按钮
        ▼
main.js generateCopilotDraft → generateCoarseDraft
        │ 请求：task（original / reply）、选项、source（推文正文）、thread（回复的原帖上下文）、选题、思路、
        │       selectedAngle / previousDraft + revisionInstruction / avoidAngle
        ▼
xcosCall('coarseGenerate', req) → creator-os.js
        │ 检查开关、请求（回复要有原推文）、AI 就绪状态；手动转交模式直接返回说明
        │ xcosCoarse.buildMessages(req)：system = 规范提示词（原创版或回复版，原样）+ 附加规则（选了就照写，不判断题材；不带入账号的个人特征）+ 示例；不收账号信息
        │                           user = 选项与要求（含【语言】：默认跟随原推）+ <source_content>（JSON 编码、转义尖括号）+ 输出格式
        ▼
chrome.runtime.sendMessage('xcos:ai-chat', { maxTokens: 3000 }) → background.js（JSON 模式按设置；与评估相同的检查、预算与调用方式）
        │
        ▼
xcosCoarse.parseResult：校验强度与分数范围、按模式检查内容；旧的适配字段忽略，有正文就用
        │
        ▼
面板：草稿卡片（只有正文，可编辑）+ 下方元数据；或角度列表
        │ 用户点「填入」才写进 X 编辑器；recordAdoptedDraft 附带 styleMeta（xcosCoarse.adoptMeta）
```

状态只在内存中（`ui.copilot.coarse`：选项、最新结果、生成时的选项键、选角度前的角度列表、修改要求输入），关闭面板即丢弃；草稿缓存（`draftCache`）中的粗鄙流条目附带结果，切换风格再切回时恢复。没有新增存储键；`styleMeta` 写在上游账号数据的采用记录中，随上游数据一起导出或清除。

### 7.8 续写与回看（Growth Engine P0）

从「近期我的爆款」选一条自己的帖子写续篇，发布后由作者确认是哪条新帖，再并排回看两条的数据。规则、来源核对与停用方法见 [GROWTH_ENGINE.md](GROWTH_ENGINE.md)。

```
view.js renderTop「续写」(seq-open) / 列表下方入口 (seq-home)
        │ main.js 点击处理：seq- 开头的操作 → sequelCall('onAction')
        ▼
sequel.js：ui.copilot = { mode: 'sequel', sequel: {...} } → renderCopilotUi
        │ view.js renderCopilotParts → growthView.renderSequelParts（主页 / 写稿 / 确认 / 回看）
        │ 「请 AI 协助」：growth.buildSequelPrompt → sequelHost.callAi(prompt, { xcosKind: 'sequel' })
        │ 「填入到 X」：share.fillComposerText(text, { autoPublish: false })，并保存草稿；不建立关联
        │ 保存 / 待确认 / 确认 / 解除 / 清除
        ▼
chrome.runtime.sendMessage('xcos:growth-op') → background.handleGrowthOp
        │ 按键排队 → 读 xcos:growth:<handle> 与 acct:<handle>.posts → growth.applyOp → 写回
        ▼
chrome.storage.onChanged → 各标签页的 sequel.js 刷新面板
```

### 7.9 账号包与导入

一个账号的账号级数据可以一次导出、一次导入。AI 模型与「数据与隐私」的开关是应用级设置，所有账号共用，不在账号包里。

| 文件 | 格式 | 内容 | 入口 |
|---|---|---|---|
| 账号包 `xcos-account-<账号>-<时间>.json` | `xcos.account.v1` | 一个账号的战略（含内容评估设置）、评估缓存、决策记录、已处理状态、续写关联与草稿 | 「账号战略」每张战略卡的「导出账号包」；「决策记录」的「导出账号包」 |
| 全量备份 `xcos-backup-<时间>.json` | `xcos.backup.v1` | 所有账号的上述数据 + 应用设置（`xcos:config`）+ `upstream`：上游面板设置（`settings` 的白名单项）与各账号的对标账号、风格卡、写作分身的使用次数、评论区黑名单 | 「数据与隐私」的「导出全量备份」 |

两种文件都不含 API Key、ChatGPT 令牌与登录信息、`xcos:usage`、`xcos:aiCompat`、自动保存的草稿（`xcos:draft:*`），以及上游的统计数据、推文缓存、接口模板、Pro 资料与自带 AI 引擎的接口设置。上游设置逐项归类在 `xcos-upstream.js` 的 `SETTINGS`（带）与 `EXCLUDED`（不带，写明原因）；合并上游后如有新增设置，测试会要求归类。

导入入口：「账号战略」的「导入（账号包 / 备份 / 战略）」与「数据与隐私」的「从备份或账号包导入」，同一流程：

```
选择文件（≤20MB）→ xcosPack.parseImport
        │ 识别：账号包 / 全量备份 / 旧版决策记录导出（xcos.data.export.v1）/ 战略导出；其他文件报「无法识别」
        │ 逐条校验：不合格或重复的记录跳过并计数（预览里提示）；战略经 strategy.validateStrategy
        ▼
导入预览（不写入）：逐账号列出文件与本机的战略版本、记录数；战略不同时给「覆盖」选项（默认不勾选）；
                   全量备份另有「同时恢复应用设置」（本机设置都是默认值时默认勾选，否则不勾选），列出变化与会被打开的上游高风险功能
        │ 「导入所选」
        ▼
战略：本机没有 → 按文件保存（保留 id 与版本，评估缓存键仍然对得上）；内容相同 → 不动；
      不同 → 默认保留本机，勾选覆盖才保存（沿用本机 id，版本 +1）
记录：store.updateData → xcosPack.mergeData（决策按编号去重；评估同键保留较新的；已处理状态保留较新的；
      本机记录一条不删；评估缓存仍按 600 条上限淘汰最旧的）
续写：xcos:growth-op { type: 'merge' } → growth.mergeState（续篇已关联别的原帖时保留本机；会成环的跳过；
      草稿按 id 补入）
应用设置（勾选时）：会打开高风险功能先确认；safety.save；「记住登录」保持本机的值
```

导入是合并，可以重复导入：第二次导入同一文件，所有计数都是 +0。

已知限制：记录合并在设置页按 `xcos:data:<handle>` 排队写入，与 x.com 标签页的写入不在同一个队列；两边恰好同时读写同一个账号时，后写的一方会覆盖先写的那次改动（与原有的设置页写入相同）。被覆盖的是导入的记录时，再导入一次即可补上；被覆盖的是 x.com 上同一时刻的改动（例如刚记下的一条决策）时，那条改动会丢失。建议导入时不要同时在 x.com 上操作同一个账号。续写记录经后台排队写入，没有这个问题。

对标账号、风格卡与黑名单跟着各自的账号导入，经上游 `store.update` 写入 `acct:<handle>`：只补本机没有的，不改也不删本机已有的。面板设置经 `store.saveSettings` 写入，只写有变化的项。

更新扩展的方式与本机数据（Chrome 159 实测，临时用户目录）：

| 方式 | 扩展 ID | 本机数据 |
|---|---|---|
| 覆盖原文件夹后点「重新加载」 | 不变 | 保留 |
| 从另一个文件夹加载（没有固定 `key`） | 变化 | 空（旧数据仍在旧 ID 下） |
| 「移除」后再加载（不论有没有固定 `key`） | 不变 | 清空，IndexedDB 也一样 |
| 从另一个文件夹加载（有固定 `key`） | 不变 | 保留 |
| 中途给 `manifest.json` 加上 `key` | 变化一次 | 空（旧数据仍在旧 ID 下） |

`manifest.json` 从 2026-12-22 起有固定 `key`（公钥），ID 为 `ohjpfaagoabkcakjddciolkpndnebipc`，与上游商店版不同；不要改动或删除它，否则所有人的设置都会变空（`xcos-upstream.test.js` 有检查）。对应的私钥没有保存：加载已解压的扩展用不到；以后如果要自己打包 .crx 并沿用这个 ID，做不到。

从没有 `key` 的旧版本切换时 ID 变化一次。文件已覆盖、还没重新加载时，设置页已是新文件、但仍以旧 ID 运行，读得到旧数据；`options.js` 的 `detectSetupHint` 比较正在运行的 manifest 与磁盘上的 manifest，在这时提醒先导出备份。重新加载后旧 ID 的扩展变为停用、数据仍在，去掉 `key` 再加载即可回到旧 ID。

### 7.10 参照上游商店版的功能

上游商店版 0.1.35 中选出的 5 项（`DEVELOPMENT_PLAN.md` §3.10），按思路重写，只用页面已经收到的数据，不另外向 X 发请求，不调用 xguru.org。

**观测区间流速**：`creator-os.js` 的 `ingestJson` 每收到一份 X 接口响应，就把其中每条推文的公开浏览数（`views.count`）与本机收到响应的时间记一次读数（`viewSamples`，按推文 ID，最多 1500 条，只在内存）。页面显示的四舍五入数字（DOM 兜底）不记。详情面板的「X 公开数据」加一行「观测区间流速」：`xcos-velocity.intervalVelocity` 取最新读数与它之前至少相隔 5 分钟的最近一次读数，算每小时增量、时间段与增量，并与发布以来的平均流速对比（≥1.2 倍为高于、≤0.8 倍为低于）；不足两次合格读数时写明原因。面板打开时这条推文有了新读数会自动刷新。刷新页面后读数重新开始。

**作者底细**：`ingestJson` 同时用 `xcos-author.extractAuthors` 从每份响应里读出用户对象（推文作者、被引用与被转帖的作者、个人主页的用户资料），按账号名小写合并（新读到的非空字段覆盖，最多 3000 个，只在内存）。详情面板在「X 公开数据」之后加一块「作者底细 · @账号」，只列响应里有的字段；关注关系来自 X 返回的当前登录账号视角，作者是当前账号时不写；某一方向未知时只写已知的方向。面板打开时读到这位作者的新资料会刷新。不调用 `AboutAccountQuery`，因此没有上游 Pro 版的平台判定所在地、改名记录、客户端来源与认证时间。

**复制为 Markdown / 导出 .md**：详情面板在「作者底细」之后加「保存为素材」。内容由 `xcos-markdown.postMarkdown` 用面板当前的推文事实生成：文件头（来源链接、作者、发布时间、类型、语言、此刻的公开数据与读取时间、导出时间；值一律 JSON 引号转义）、正文（行首会变成 Markdown 结构的写法加反斜杠）、`radar.extractTweetFacts` 新增的 `media`（https 的 twimg.com 图片与视频封面，最多 4 个）、被引用的推文。推文卡片里有 X 文章阅读视图（`[data-testid="twitterArticleRichTextView"]`，块元素带 `data-block="true"`）时，`readArticle` 把正文转成 Markdown，按文章导出并用标题命名；没有阅读视图的文章只有标题与摘要并写明。「复制为 Markdown」点击时生成并写入剪贴板；「导出 .md」是面板里的 `<a download>`，`renderPanel` 每次重绘时生成新的 Blob 地址（旧地址 30 秒后释放），由用户点击下载，`onPanelClick` 对它不拦默认动作。不发请求、不写入存储、不需要 `downloads` 权限。

**通知页显示被回复的原帖**：`decorate` 在徽章之后调用 `decorateReplyParents`，只在 `/notifications` 路径工作。对每条推文卡片，用它的推文事实（接口响应里的 `in_reply_to_status_id_str`；只有 DOM 兜底时没有，不显示）经 `xcos-reply-parent.parentFor` 找原帖：先查本页的推文事实缓存，再经 `main.js` 的 `xcosHost.getOwnPost` 查本账号已同步的帖子（`acct:<handle>.posts`，按 ID 建索引，返回副本）。找到后在卡片里回复正文（没有正文时是图片、视频、链接卡片或操作栏）所在的那一块前面插入一个带封闭 Shadow DOM 的节点；节点按「回复 ID + 原帖内容 + 主题」记键，重绘时内容与位置不变就不动。Shadow 根上拦下 `click`、`auxclick`、`pointerdown`、`mousedown`、`mouseup`、`keydown` 的冒泡，因此点原帖链接只打开链接（新标签页），不触发 X 的整行跳转。卡片消失、离开通知页、X Creator OS 关闭时移除。

### 7.11 写稿草稿自动保存

```
生成完成 → onDraftGenerated → 立即保存；修改正文 / 切换方向 → scheduleDraftSave（0.6 秒）；pagehide → 立即保存并记下「离开时开着」
        │ saveDraftNow：xcosDrafts.buildEntry（内容没变就不写）→ chrome.storage.local['xcos:draft:<handle>:<id>']
        ▼
setHandle → loadSavedDrafts：读出并校验，清掉过期与损坏的
        ├ 离开时开着、同一页面、2 分钟内、没填入 X → 自动接回
        ├ 同一条推文再点写稿 / 评价 → openCopilotForSource 直接接回（带了新的思路或选题、自由写作、拆解来的除外）
        └ 其他 → 写稿面板的「未发布草稿」列表
```

- 一次写稿一个键，各标签页只写自己的键，不会互相覆盖；列表经 `storage.onChanged` 同步。
- 接回（`restoreSavedDraft`）不调用 AI、不发请求。「重新写」从头开始，原来那份留在列表里。
- 由插件点击发布成功后删除，并标 `draftClosed`：待写的保存和离开页面时的保存都不会把它写回去；继续修改或重新生成时另存一份。只填入的标「已填入 X」。由用户自己点 X 的发布按钮时插件不知道是否已发布，草稿留到过期或手动删除。
- 只在 X Creator OS 开启时工作。续写草稿由 `growth.js` 保存，不经过这里。

### 7.12 「引用短评」直接引用原推

```
「引用到 X」→ xcosQuote.targetFor(cp)（按正在显示的草稿的写法；要有原推链接）
        → share.fillComposerText(text, { quoteUrl, openQuote })
        → openQuoteComposer：已有发帖框 → 只看它是不是带着这条原推
              ├ 页面上找到原推自己的转推按钮（被别人引用的那张卡片不算）→ 点开菜单 → 唯一的「引用」→ 等发帖框与原推卡片
              │     card：确认是这条原推 → 填正文        unsure：没认出卡片 → 只填正文，提示先检查
              └ 找不到按钮、菜单里没有「引用」或出错 → 普通发帖框，正文末尾附原推链接（link）
```

- 按钮与菜单的选择器：`[data-testid="retweet"]` / `unretweet` / `[data-engagement-action="retweet"]`；菜单项优先按 `href="/compose/post"` 认，其次按文字；`retweetConfirm`、`unretweetConfirm` 一律排除。X 改版后认不出时会走链接，不会误点。
- 「一键发布」只在 `card` 时继续点发布，其他情况只填入。

### 7.13 更新后的旧页面

扩展更新后，没刷新的页面里旧脚本与扩展断开，`chrome.runtime.getURL` 会抛错。`view.js` 在启动时记住根地址（`extUrl`），图标照常显示；`store.extensionGone()` 为真且 X Creator OS 开启时，写稿面板显示「刷新页面」提示，只在用户点击时刷新。

### 7.14 写作分身：排列、匹配与就地展开的风格卡

写稿面板与「评论区巡检设置」共用 `view.renderVoicePicker`。以下只在 X Creator OS 开启时生效（`voicesApi()` 非空），关闭时输出与上游相同。

- **分身库**：`acct:<handle>.benchmarks.list`（上游），每个 X 账号一份，风格卡在每条的 `styleCard`。X Creator OS 只加一个字段 `voiceUses`（使用次数）。全量备份（§7.9）带 `voiceUses`，恢复时本机已有计数的不动。
- **排列**（`xcosVoices.order`）：选中的最前，其余按 `voiceUses` 从多到少，相同时沿用上游 `sortBenchmarksForVoice` 的顺序。面板仍最多列 12 个，其余用输入框找。次数在 `markVoiceUsed` 里加一，与上游记「最近用过」是同一处：写稿生成、巡检起草。换了分身后列表滚回开头（比较 `data-vp-sel`），否则停在原处。
- **输入匹配**（`xcosVoices.suggest / pick`）：账号与名字经 `textMatch.foldText` 折叠后比较，依次为账号相同、名字相同、账号开头、名字开头、包含；最多 5 条。输入的是主页链接时只认那一个账号。输入时 `patchVoiceSuggest` 只换候选列表，不重绘输入框。回车与「设为分身」使用高亮的那一条。
- **风格卡**（`view.renderStyleCardBlock`，从对标详情页抽出，三处共用）：展开状态是 `ui.copilot.styleCardFor` / `ui.replyGuard.styleCardFor`，值为账号名，换了分身自然收起。编辑与报错记着属于哪个账号（`bmStyleEditFor`、`bmStyleErrorFor`），不会显示到别的账号上。正在编辑风格卡时，面板头部不重绘。
- 没有主面板的页面（`!isPanelAllowed()`，如推文页）上，「+ 对标」改为打开输入框。

### 7.15 云端同步

账号主人要在换电脑、重装插件后自动恢复原来的设置，并且只用自己的服务器。上游的 Pro 云同步要付费、数据存在 xguru.org，也不认识 X Creator OS 的内容，因此另做一套来代替它：`proCloud` 不再列入 `SAFETY_FEATURES`，没有开关、始终关闭，上游代码里的检查保留，合并上游时不用改。

```
各台电脑的扩展后台 ──HTTPS──> Cloudflare 隧道 ──> sync-server（NAS 上的容器）──> PostgreSQL
```

**拆成小项**（`xcos-sync-items.js`）。本机存储里一个键常常装着很多东西，例如一个 X 账号的全部上游数据是一个键。整键同步的话，两台电脑各改一处就会互相盖掉，所以拆开：每个设置一项、每个分身一项、每份草稿一项、每天的评估与决策各一项。写回时只改收到的那几项，同一个键里的其他内容不动。

| 类 | 内容 | 何时送出 | 旧版本 |
|---|---|---|---|
| `note` | 用户自己写的、选的：上游设置、账号战略、分身与风格卡、黑名单 | 改动后约 3 秒 | 改掉与删掉的都留 |
| `mark` | 自动产生的记录：评估、决策、续写、草稿、使用次数 | 改动后约 3 秒 | 只在删除时留 |
| `stat` | 从 X 取来的统计：每日数据、帖子数据、请求模板 | 最多每 30 分钟一次 | 只在删除时留 |
| `sealed` | API Key、AI 接口设置、总开关与安全开关 | 改动后约 3 秒，加密 | 不留 |

不同步的有：ChatGPT 登录、XGuru Pro 令牌、诊断日志、AI 用量、连接码本身、抓来的热点与标杆推文。完整清单与原因在 `EXCLUDED` 与 `ACCT_SKIPPED`；上游新增设置或账号字段时，测试会失败并提醒归类。请求模板只在 `authorization` 是 X 网页版对所有访客相同的公开标识时才同步。

**同步一次**（`xcos-sync.js` 的 `cycle`，只在后台运行，一次一件事）：

1. 扫描：把本机存储拆成小项，与上次同步时的指纹比较，得到本机改了哪些、什么时候改的，先存进 `xcos:syncState`。
2. 读取：`GET /v1/changes?since=<上次读到的版本号>`。本机没改过的直接写回；两边都改过的合并。
3. 送出：`POST /v1/push`，每一项带「我上次看到的版本号」。服务器发现别的电脑先改过时不覆盖，把它的那份带回来，再合一次（最多 4 轮）。

触发时机：本机存储变化、浏览器启动、扩展更新、打开或切回 X 页面（离上次同步不到 1 分钟时不再读）、设置页点「立即同步」。没有定时器，因此不需要 `alarms` 权限：两台电脑同时开着时，另一台的改动在下次切回 X 页面时出现；连不上时积下的改动，恢复后在下一次触发时送出（失败后 30 秒到 5 分钟内不重试，「立即同步」除外）。

**两边都改过同一项**（`merge`）：记录类取合集，同一条以后改的为准；风格卡看它自己的更新时间，一边提炼了风格卡、另一边只改了赛道时两处都保留；其余以改动时间晚的为准。用的是各台电脑自己的时钟，比服务器快的按服务器时间算。

**第一次连接**：本机没有自己的内容（刚装好）时直接恢复。两边都有、且有不同的 `note` 或 `sealed` 项时不连接，先列出差别让用户选以哪边为准；其余的项合并。连接后若打开了上游高风险功能，设置页会写明是哪几个。

**特殊情况**：

- 页面恰好在同步写回的同一刻存了旧内容：写回后 1.5 秒内又变回原样的，再写一次；超过这个时间的当成用户自己改的。
- 服务器换了数据库或从旧备份恢复：版本号或数据库标识对不上时，本机从头比较并补送。
- 加密项解不开（换过连接码、密文被改过）：当作云端没有，重新送本机的，不删本机内容。
- 没有同步 Key 时，两台电脑可以各用各的 AI 服务：接口换了域名而本机存着自己的 Key，就不跟着换，免得把这家的 Key 发给另一家。
- 另一台电脑清掉了 Key 或关掉了 Key 同步：本机的 Key 保留。
- 认不出的项（别的电脑上版本更新）：不动它。
- 续写记录原本由后台按账号排队写入，同步写回时排在同一个队列里（`syncLock`）。

**连接码**：`xcsync1.<服务地址>.<密钥>`，在设置页生成。密钥经 HKDF 得到两把互不相关的：访问令牌交给服务器验证，加密密钥（AES-GCM）不离开各台电脑。服务器只存访问令牌的 SHA-256。项的名字参与校验，服务器不能把一项的密文换到另一项上。

**服务端**：三张表，`sync_meta`（数据库标识）、`sync_items`（当前内容）、`sync_history`（旧版本）。内容用 `json` 而不是 `jsonb` 保存，因为后者拒收 `\u0000` 与半个表情。写入用一把事务级的咨询锁排队，版本号取「上一个 + 1」与当前毫秒数中较大的，从旧备份恢复后也不会倒退。

**界面**：设置页「数据与隐私」的「连接我自己的后端服务」（`syncPanel.switchRow`）代替上游的 Pro 开关，连接、历史版本等在「云端同步」。X Creator OS 开启时，主面板标题栏的 Pro 入口换成「云同步」，连接后在下方显示状态，点开是设置页的「云端同步」；其他 Pro 入口（引擎「Pro 云端」、「官方精选包」、开通提示）不显示。关掉 X Creator OS 时面板与上游相同。上游「清空数据」的确认框会写明云端与其他电脑也会一起清空。

### 7.16 热点「智能初筛」

每个账号一个开关，默认关闭。流程是规则过滤 → SimHash 近似去重 → 计分与名额，全部在本机同步完成，不发请求。

- **存什么**：原榜 `radar.items` 照旧由 `mergeRadar` 维护，开不开都一样。开启时，合格但原榜收不进的帖另存在 `radar.extra`（≤120 条）。名单、分数与分组在打开「热点」时由 `buildView` 推算，不写入存储。
- **按 ID 找来源**：「借势写」「+ 对标」经 `radar.radarTweets(acct)` 查两处候选。自动弹出（`shouldAutoPeek`）仍只看原榜。
- **去重**：引用来源与外部链接相同，且正文规范化后相同；或指纹距离 ≤3、一条完整包含另一条、多出的部分不超过 12 个字且不含数字、否定、更正、暂停等词，才折叠。正文中间有改动（越南 / 泰国、2 亿 / 3 亿）一律分开保留。距离 4–6 只标「有相似稿」并降低新颖分。只和组里的代表比较，不会连环合并。
- **账号隔离**：时间线写入前用 `detectHandle()` 核对当前账号；`updateAccount(h, fn)` 只写回发起时的账号。兴趣表单记着所属账号，切换后不会保存到另一个账号。
- **反馈**：`radarFeedback` 为 `{ resetAt, votes: { <推文 ID>: { v, at, key, w } } }`，`v` 为 1 对口、-1 不要、0 已撤销；`key` 是正文指纹，`w` 是作者与最多 30 个词。标过「不要」的帖仍参加去重，再把所在的整组移出，所以同稿的其他转载不会顶上来；原帖过期后靠 `key` 认出原样转发。撤销与清空都留记录，云端同步时另一台电脑才不会把旧的带回来。
- **学习**：每个词的对口率取 `(对口次数 + 2 × 总体对口率) ÷ (总次数 + 2)`，与总体对口率的对数几率之差就是权重；只见过一次的不算。一条帖子取影响最大的 8 个词相加，经 `tanh` 压到 ±15 分，与罚分一起并入初筛分。满 30 条且两种各至少 5 条才启用。类别与名额不变，跨主题位仍按热度、探索位仍按哈希选。
- **时间线标分**：`radarPrefilter.feed` 另设一个开关，默认关闭。分数在 `/home` 与帖子页显示，✓ / ✕ 只在 `/home`。推文取自 `HomeTimeline`、`HomeLatestTimeline` 与帖子页的 `TweetDetail`、`TweetResultByRestId` 响应；只在帖子页见过的（点开的广告、固定列表里的帖子）回到主页仍不标。`prefilter.rate` 用同一套计分，只是不设 500 曝光与 24 小时的门槛，也不与其他帖比相似。分数由战略徽章显示：`creator-os.js` 经 `xcosHost.getFeedMark(id)` 取得，先后是 AI 评估 > 风险 > 初筛分 > 赛道命中，点开是战略价值分析。`feed-marks.js` 只放紧跟其后的 ✓ / ✕；X Creator OS 关闭、没有徽章时才连分数一起显示。两者由原有的时间线扫描补上，内容与位置没变就不碰页面，避免自己触发下一轮扫描。✓ / ✕ 与「热点」卡片共用 `renderVoteButtons`。按钮说明不能含「回复、喜欢、更多」这类字，也不能带 svg，否则会被现有代码认成 X 自己的按钮。反馈与面板共用 `voteRadar`，写入前核对标记所属的账号。只加标记，不折叠、不改次序。
- **时间线折叠**：`radarPrefilter.fold`，标分打开时才有，默认关闭。原因依次是点过 ✕（或正文与点过的相同）、重复（同一分页里先出现的留着，沿用 `relate`，短文不算）、低分（D 级，只在确定是 For you 时）。分页看页面上选中的是第几个，认不出时不按分数折。
  - X 的时间线是虚拟列表，记住每条帖子的高度，滚动时拆掉重建。所以每条帖子只定一次（键为「分页:推文 ID」），不随分数变；只折屏幕下方的或刚出现不到 1 秒的；`refold` 在 `MutationObserver` 回调里直接执行，等到下一帧才折会让高度反复变化。
  - 低分连续最多折 5 条。整屏都折掉时，X 会以为快到底了而不停加载。
  - 对话串按 `replyToId` 认：主页响应里有回复指向它的不折。这个字段只加在回复上，回复不进热帖池，不会存下来。
  - 离开主页时不展开：帖子可能还在图片弹窗后面，返回时也要与 X 记住的高度一致。
- **关闭**：显示原榜。兴趣与反馈保留，补充候选不再收新的，过期（24 小时）的照常清掉。
