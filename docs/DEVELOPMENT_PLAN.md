# X Creator OS · 开发计划与技术方案

> 目标闭环：打开 X → 浏览时间线 → 点击推文价值分析 → 获取战略评分 → 查看推荐行动和原创切入角度 → 手动选择是否参与。
> 完成该闭环后暂停新增大功能，等待实际使用反馈。

## 1. 现状结论（Phase 0 审计）

详见 [ARCHITECTURE.md](ARCHITECTURE.md) 与 [SECURITY_REVIEW.md](SECURITY_REVIEW.md)。

### 1.1 可直接复用

| 能力 | 来源 |
|---|---|
| 被动读取时间线 / 推文详情 GraphQL 响应 | `net-tap.js` → `main.js ingestTimeline / ingestTweetContextCapture` |
| 推文 DOM 定位、头部插入点、引用卡片识别、正文与回复上下文提取 | `copilot.findFeedTweetTargets`、`findQuotedTweetTargets`、`extractTweetFromContainer` |
| 爆款评分、平均流速（累计浏览 ÷ 发布时长）、DOM 计数兜底 | `radar.scoreTweet`、`buildVelocityInsight`、`extractDomTweetMetrics` |
| 广告识别（timeline entry 层 `promotedMetadata`） | `radar.promotedTweetIdFrom` |
| 自定义 OpenAI 兼容 API 的后台请求、可选域名权限申请 | `background.js`、`main.js` |
| 按账号分区存储与串行更新队列模式 | `store.js` |
| 诊断日志敏感字段过滤 | `log.js` |
| 收益单价只按本人历史发放校准 | `estimate.js` |

### 1.2 需要改造

| 项 | 原因 | 方式 |
|---|---|---|
| 推文解析的「未知」语义 | 浏览量未知时丢弃推文，粉丝缺失记为 0 | `radar.js` 新增 `extractTweetFacts / extractTimelineFacts`，原函数不变 |
| 中文关键词匹配 | 上游只有用于画像的 2–3 字切词，没有简繁兼容 | 新增 `text-match.js`（简繁折叠、全半角、中文连续文本子串匹配、英文词边界） |
| AI 调度 | 上游没有超时以外的约束；Key 经内容脚本传递 | 扩展 `ai-brain.js` 的网关工具函数；后台新增 X Creator OS 专用网关，Key 只由后台读取 |
| 上游高风险功能 | 默认开启 | Phase 0 已加安全策略层，默认关闭 |
| 标杆账号属性与分类 | 只有赛道 id | Phase 3 扩展 `benchmarks.js` |

### 1.3 必须新增

`strategy.js`（账号战略）、`content-judge.js`（初筛与评估）、`decision-log.js`（评估缓存与决策记录）、`xcos-store.js`（存储适配）、`creator-os.js` + `xcos-view.js`（页内徽章与详情面板）、扩展设置页、后台 AI 网关；后续阶段再加 `topic-bank.js`、`post-review.js`、`action-planner.js`。

不机械创建重复模块：Phase 1 不新建 `action-planner.js`，「推荐行动」由 `content-judge.js` 的评估结果承载；Phase 4 的每日计划再独立成模块。

### 1.4 对现有系统的影响

- 对上游文件只做少量、可定位的修改：安全策略检查、`main.js` 中 5 处挂钩（账号识别、时间线 JSON、推文详情 JSON、信息流装饰、路由切换）、首次引导弹窗关闭状态持久化、`store.js` 的「清空数据」只清上游数据、`view.js` / `share.js` 隐藏自动发布按钮、`net-tap.js` 关闭代发、`tz.js` / `view.js` 的时区预设补充中南半岛与对应国旗图标。
- 新数据全部使用 `xcos:` 前缀的独立存储键，不修改上游的 `acct:*` 与 `settings` 结构。
- 上游测试必须保持全部通过；新增测试放在 `tests/xcos-*.test.js`。

## 2. 分阶段计划

| 阶段 | 内容 | 状态 |
|---|---|---|
| Phase 0 | 审计、基线、安全策略层、独立名称与图标、设置页骨架 | 已完成 |
| Phase 1 | 多账号战略、阶段选择、觀筑先生预设、中文关键词兼容、本地初筛、战略徽章、AI 语义评估、结构化结果、详情面板、手动选择与决策记录、导出 | 已完成开发，等待使用反馈（见 §3.5） |
| Phase 2 | 手动触发 AI 草稿、回复角度深挖（L2）、人工反馈统计 | 先行项已开发：「帮我写稿 / 帮我评价」、爆款拆解、评论区巡检、风格卡提取与爆款公式解读（均为手动发起）改用 X Creator OS 的 AI 设置，原创角度可直接打开写稿面板（见 §3.6；未在真实账号上验证）；其余未开始 |
| Phase 3 | 原创选题库、标杆账号分类与候选发现、选题导出 | 未开始 |
| Phase 4 | 原创主帖 / 回复发布前审核、每日行动计划、每周资产目标 | 未开始 |
| Phase 5 | 复盘闭环、反馈准确率、官方 Analytics CSV 导入、数据口径核查、观测区间流速 | 未开始 |

## 3. Phase 1 技术方案

### 3.1 模块

| 文件 | 类型 | 职责 |
|---|---|---|
| `src/core/text-match.js` | 纯函数 | 文本折叠（简繁、全半角、大小写）、关键词匹配、语言与简繁判断、文本哈希 |
| `src/core/strategy.js` | 纯函数 | 战略 Schema、五个运营阶段、觀筑先生预设、校验与归一化、版本号、导入导出、复制 |
| `src/core/content-judge.js` | 纯函数 | L0 本地初筛、评估提示词、AI 输出解析与 Schema 校验、本地约束与最终评分、缓存键 |
| `src/core/decision-log.js` | 纯函数 | 评估缓存（上限 600 条）、决策记录（上限 3000 条）、已处理判断、导出 |
| `src/core/xcos-store.js` | 存储适配 | `xcos:strategy:<handle>`、`xcos:data:<handle>` 的读写与串行更新队列 |
| `src/core/radar.js` | 扩展 | `extractTweetFacts / extractTimelineFacts`（保留 null） |
| `src/core/ai-brain.js` | 扩展 | 并发闸门、可重试判断、退避、每日预算、JSON 文本提取 |
| `src/background.js` | 扩展 | `xcos:ai-chat` / `xcos:ai-status` / `xcos:ai-abort` 网关，`xcos:ai-models` / `xcos:ai-compat-reset`（仅设置页）；Key 只在这里读取 |
| `src/content/xcos-view.js` | 纯函数 | 徽章与详情面板 HTML（全部转义） |
| `src/content/creator-os.js` | 内容脚本 | 推文事实缓存、徽章注入、面板交互、评估流程、决策记录 |
| `src/options/*` | 扩展页面 | 账号战略、内容评估、AI 模型、数据与隐私、决策记录 |

### 3.2 评估分层

- **L0 本地初筛**（每条可见推文，零成本）：广告、垃圾 / 诱导互动、互关互推、排除领域、黑名单、已处理、重复、时效、语言、核心 / 延伸赛道关键词。徽章显示「初筛」，不显示数字分，避免把规则结果伪装成 AI 评分。
- **L1 AI 评估**（仅用户点击「分析价值」时）：返回结构化 JSON，本地校验后按用户权重计算总分，再应用本地约束。
- **L2 深度分析**：Phase 2 再做。

### 3.3 关键设计决定

1. **战略设置放在扩展设置页**，不放在 x.com 页面内：设置页运行在扩展自身源，Key 输入不经过 x.com 页面；表单较长，也不适合塞进侧栏面板。
2. **新 AI 功能只支持自带 Key 的 OpenAI 兼容 API**，不使用 X Grok（见 SECURITY_REVIEW H4）。
3. **总分由本地计算**：AI 只给各维度分与理由，总分按用户权重加权；赛道相关性不足时设置上限（相关性闸门），保证「高流量无关内容」得不到高分。
4. **评估结果与推荐行动必须一致**：本地按分档校正 AI 推荐行动，并把每次校正写进 `adjustments` 展示给用户。
5. **决策记录只记录用户本人的选择**，不会触发任何 X 操作。

### 3.4 Phase 1 不包含

小批次评估当前可见推文、草稿生成、选题库、标杆分类、发布前审核、每日计划、观测区间流速、Analytics CSV 导入、阶段切换建议（任务书允许系统建议切换阶段，Phase 1 只做用户手动选择）。

### 3.5 Phase 1 完成情况

已实现 §3.1 中的全部模块，闭环「打开 X → 浏览时间线 → 点击徽章 → 分析价值 → 查看战略评分、推荐行动与原创角度 → 手动选择 / 反馈」可用。

| 项 | 状态 |
|---|---|
| 单元测试 | `npm test` 284/284 通过（上游 125 + Phase 0 9 + Phase 1 119 + Phase 2 先行项 28 + 使用反馈 3） |
| 浏览器端到端（模拟 x.com 页面 + 模拟 AI 服务） | 48/48 通过（模拟 OpenAI 推理型模型时 53/53）；首次引导弹窗关闭记录 17/17、上游「清空数据」保留 X Creator OS 数据 14/14、决策记录页账号名原始大小写 8/8、统计时区中南半岛预设 8/8、手动转交 23/23、ChatGPT 账号登录与调用（模拟 OpenAI）35/35、「记住登录」（真实重启浏览器）34/34、帮我写稿、爆款拆解、评论区巡检、风格卡、爆款公式与粗鄙流（Phase 2 先行项）87/87 通过。见 `ACCEPTANCE_TESTS.md` §5 |
| ChatGPT 账号（Sign in with ChatGPT） | 已实现。2026-12-20 已用真实账号验证登录（登录标签页自动关闭）、获取模型列表、测试连接与 x.com 上的评估，OpenAI 的授权通知确认请求计入 ChatGPT 套餐额度；退出登录时 OpenAI 确认吊销，但「已连接应用」里的记录仍在（与 OpenAI 文档一致），断开后「重新注册应用」再登录，列表只剩 1 条；打开「记住登录」后重启浏览器可直接分析、没有新的授权邮件（续期请求在真实账号上可用）；同一会话中到期前的自动刷新未实测；两处做法与 OpenAI 文档不同（读取登录标签页网址代替本机监听、令牌放在内存会话存储），另有默认关闭的「记住登录」（续期令牌存本机，进一步偏离文档，由用户选择），见 `SECURITY_REVIEW.md` §5 第 11 项 |
| 真实 x.com 手动验收 | 未做，步骤见 `ACCEPTANCE_TESTS.md` §6 |
| 标注集一致率（≥80% 目标） | 未测量：40 条标注为开发者草稿，需账号主人复核后用 `scripts/xcos-eval.js` 运行 |

与 §3 方案的差异：

- 关键词匹配器按战略对象缓存（WeakMap），而不是按 id / 版本号缓存，避免设置页编辑未保存时读到旧匹配器。
- 原创角度不直接填入编辑器：「复制角度」只写剪贴板；Phase 2 先行项的「用这个角度写稿」打开写稿面板，草稿由用户点「填入」。
- AI 调用方式由一种扩展为三种：API（自带 Key）、ChatGPT 账号（Sign in with ChatGPT，用 ChatGPT 套餐额度）、手动转交（复制粘贴）。三种方式共用同一套提示词、校验、计分与约束，评估记录用 `channel` 区分。
- 觀筑先生预设的「排除领域」留空（任务书未给出），设置页提示用户补充。

后续：暂停新增大功能，按使用反馈修正 Phase 1（关键词、提示词、权重、徽章位置等），再决定 Phase 2 的范围。

### 3.6 Phase 2 先行项：帮我写稿、爆款拆解、评论区巡检、风格卡与爆款公式

账号主人要求先让「帮我写稿」可用，随后要求爆款拆解、评论区巡检（回复守卫）、风格卡提取、爆款公式解读也改用 X Creator OS 的设置。上游这几项默认用 X Grok，Phase 0 已把它关闭，因此原来不可用。

- 做法：不改上游的提示词与结果解析。在上游 AI 大脑中注册 `xcos` 引擎；上游选中的引擎被安全策略关闭时，写稿、拆解、手动巡检、风格卡与手动的爆款公式解读改用它。它经 `xcos:ai-chat` 调用扩展设置页配置的 ChatGPT 账号或 API，并在上游提示词外加上规则与账号战略（风格卡不带战略）（`src/core/xcos-draft.js`，流程见 `ARCHITECTURE.md` §7.6）。
- 入口：信息流的「帮我写稿 / 帮我评价」（上游）、详情面板原创角度旁的「用这个角度写稿」（新增，预填思路方向）、流速徽章的「拆解这条」（上游）、上游面板的评论区巡检、对标详情页与写作分身旁的「提炼风格卡」、「我的」面板爆款公式卡片的刷新。都只打开面板或说明，生成需用户点击；拆解在上游原是打开即生成，改用 X Creator OS 时加了「开始拆解」这一步，先展示发送范围；巡检在召唤页展示发送范围；写作分身旁的「提炼风格卡」原是点击即提炼，改用 X Creator OS 时改为打开对标详情页，在那里展示发送范围；爆款公式的刷新原是点击即解读，改用 X Creator OS 时先在卡片内展示发送范围，点「开始解读」才发送。
- 范围：上游所有用户点击发起的 AI 调用；自动巡检与爆款公式自动解读在这种情况下不运行（见 `SECURITY_REVIEW.md` §5 第 13 项）。
- 不含：回复角度深挖（L2）、人工反馈统计、草稿与决策记录的关联、发布前审核（Phase 4）。
- 待验证：真实账号与真实 x.com 上的写稿、拆解、巡检、风格卡与爆款公式效果、规则的遵守情况（`ACCEPTANCE_TESTS.md` §6.4）。

### 3.7 Phase 2 先行项：粗鄙流写作风格

账号主人提供了《粗鄙流爆款创作规范 V3.0》（`docs/COARSE_SATIRE_SPEC.md`），要求按规范新增这一写作风格。

- 接入方式：作为写稿面板里的一个风格卡片，原创与回复共用面板、各用规范中的提示词。复用写稿面板的入口、草稿卡片、填入流程与采用记录，以及 X Creator OS 网关的调用方式与校验思路；不新增后端、存储键或权限，不改上游提示词。规范要求结构化输出，而上游写稿是纯文本解析，所以粗鄙流不走上游 AI 大脑，单独经 `coarseGenerate` 调用 X Creator OS 网关（`src/core/xcos-coarse.js`，流程见 `ARCHITECTURE.md` §7.7）。
- 范围：选项（风格 / 强度 / 输出模式 / 语言）、分析角度后选角度写稿、多版本、迭代指令、不适合时退回常规、正文与元数据分开、采用时记录风格信息。
- 不含：X Creator OS 详情面板与评论区巡检中的粗鄙流推荐、按风格对照的数据统计、事实核查（只有模型给出的待核实提示）、多角色配置（角色固定为觀筑先生）。
- 待验证：规范 §7.2 的回归数据需真实模型（`ACCEPTANCE_TESTS.md` §7）。

## 4. 同步上游

```bash
git fetch upstream
git checkout creator-os
git merge upstream/main   # 冲突集中在 main.js / view.js / share.js / net-tap.js / background.js / manifest.json 的挂钩处
npm test
```
