# X Creator OS · 战略引擎说明

> 对应代码：`src/core/strategy.js`、`src/core/text-match.js`、`src/core/content-judge.js`、`src/core/decision-log.js`。
> 本文件描述 Phase 1 的实际实现；改动代码时同步更新本文件。

## 1. 设计原则

1. **判断，不代写**：AI 只给维度分、理由、行动建议和最多 3 个原创切入角度，不生成完整推文或回复。
2. **规则结果不冒充 AI 结果**：本地初筛（L0）只输出「核心 / 延伸 / 未命中 / 风险」等级别，不输出数字分；数字战略分只来自 AI 评估（L1）。
3. **总分在本地计算**：AI 返回五个维度的分数，总分按用户权重在本地加权，再应用本地约束。每次本地改动都写入 `adjustments`，在详情面板中展示。
4. **阶段由用户选择**：代码中没有自动切换阶段或自动修改目标的逻辑。
5. **未知就是未知**：缺失的指标保留 `null`，提示词中写「未知」，界面显示「未知」，不估算。

## 2. 账号战略 Schema（`xcos.strategy.v1`）

每个 X 账号一份，存储键 `xcos:strategy:<handle 小写>`，账号之间互不影响。

| 字段 | 说明 |
|---|---|
| `id` / `version` / `createdAt` / `updatedAt` | `version` 仅在内容指纹变化时递增；评估缓存键包含版本号，改战略后旧评估自动失效 |
| `accountHandle` / `accountName` | Handle 只允许 1–15 位字母、数字、下划线 |
| `bio` / `background` | 账号简介与背景（≤2000 字） |
| `coreTracks` / `extendedTracks` / `excludedDomains` | `[{ name, keywords[] }]`，最多 40 个，每个最多 80 个关键词 |
| `targetAudience` / `goals` / `goalNote` | 目标受众、按优先级排序的目标、目标备注 |
| `primaryLanguage` / `contentLanguages` | `zh-Hant`、`zh-Hans`、`en`、`ja`、`ko` |
| `writingStyle` / `originalPrinciples` / `replyPrinciples` | 写作风格与原则，只用于提示词摘要 |
| `stage` | `cold_start`(A) / `precise_growth`(B) / `brand_building`(C) / `commercial`(D) / `steady`(E) |
| `dailyTargets` / `weeklyTargets` | Phase 1 只保存，Phase 4 每日计划再使用 |
| `benchmarkHandles` / `blockedHandles` / `trustedHandles` | 黑名单与白名单不能重叠（校验报错） |
| `evaluation` | 见 §5 |

`validateStrategy` 返回 `{ ok, value, errors, warnings }`：

- **错误**（不允许保存）：Handle 无效、没有核心赛道、黑白名单重叠、不是 JSON 对象。
- **提醒**（允许保存）：未设置排除领域、未设置目标受众、未知阶段（改为冷启动）、关键词超限被截断等。

导入导出格式 `xcos.strategy.export.v1`；导入时逐条校验，失败的条目单独报告，不会覆盖已有战略，除非用户确认。

### 2.1 五个运营阶段

| 代码 | id | 名称 | 关注点（写入提示词） |
|---|---|---|---|
| A | `cold_start` | 冷启动 | 明确专业定位、发现精准受众、寻找垂直标杆、高质量原创、有信息增量的真实回复、避免无关热点与低质高频互动 |
| B | `precise_growth` | 精准增长 | 精准关注者比例、认证首页曝光、稳定核心方向、有效选题 |
| C | `brand_building` | 专业品牌建设 | 代表作、深度长文、原创案例数据研究、可辨识观点与风格 |
| D | `commercial` | 商业转化 | 真实潜在客户、专业服务与真实产品、信任、避免无关推广 |
| E | `steady` | 稳定运营 | 创作效率、核心受众关系、长期质量、定期复盘 |

### 2.2 觀筑先生（@ArchAsset）预设

`strategy.PRESETS` 中的 `archasset`，只能导入到 Handle 为 `ArchAsset` 的账号（详情面板只在当前账号匹配时显示「导入预设」；设置页从预设创建时可以指定 Handle）。

- 阶段：A 冷启动（用户可在设置页修改）。
- 主语言 `zh-Hant`；内容语言 `zh-Hant / zh-Hans / en`；AI 输出语言默认 `zh-Hans`。
- 核心赛道 11 个：建筑设计、住宅产品、房地产、酒店运营、公寓运营、物业管理、城市更新、不动产资产运营、资产保值增值、选房方法、建筑空间品质。
- 延伸赛道 10 个：城市经济、土地财政、人口与城市发展、东南亚不动产、AI 赋能建筑及资产运营、智能建筑、PropTech、商业模式、资产定价、风水与居住环境。
- 目标（按优先级）：建立专业影响力 → 吸引精准关注者（含认证用户）→ 提高原创主帖认证首页曝光 → 积累原创代表作 → 总曝光增长；备注「不得为了第五项目标（总曝光增长）牺牲前四项目标」。
- **排除领域为空**：任务书没有给出排除领域，预设不擅自填写。设置页会显示提醒；在用户补充之前，本地初筛不会因领域直接判为风险，AI 仍按「与核心赛道无关 → 降分」处理。

关键词是开发者整理的初稿（中文简繁、常见英文术语），需要账号主人在使用中补充和删减，见 §8。

## 3. 中文关键词匹配（`text-match.js`）

- `foldText`：NFKC（全角转半角）→ 小写 → 繁体转简体（约 1,200 个常用字对照）→ 合并空白。关键词与正文都先折叠，因此「建築」「建筑」「ＡＩ」「ai」都能互相匹配。
- **中文关键词**：去掉空格后做子串匹配（中文没有词边界）。
- **英文 / 数字关键词**：按词边界匹配，`AI` 不会命中 `said`；短英文词仍可能误命中常见用法（见 §8）。
- `detectLanguage`：按假名、谚文、汉字、拉丁字母比例判断 `ja / ko / zh-Hant / zh-Hans / zh / en / mixed / unknown`；简繁两边都存在的共享字（台、只、系、干、后、里、面等）不计入简繁判断。
- `hashText`：折叠后文本的 FNV-1a 哈希，用于缓存键与重复正文识别。

## 4. L0 本地初筛（`localScreen`）

每条可见推文都会执行，零网络请求。输入来自 GraphQL 被动采集（`radar.extractTweetFacts`）；没有 GraphQL 数据时退回 DOM 提取（计数可能缺失，记为未知）。

| 标记 | 严重度 | 条件 |
|---|---|---|
| `promoted` | hard | timeline entry 层有推广标记 |
| `spam` | hard | 引流、带单、空投、外部群组等模式 |
| `mutual_follow` | hard | 互关、互推、follow back 等 |
| `excluded_domain` | hard | 命中排除领域关键词 |
| `blocked_author` | hard | 作者在黑名单 |
| `engagement_bait` | soft | 点赞转发抽奖、扣 1 领取、giveaway 等 |
| `language_mismatch` | soft | 语言不在内容语言范围内 |
| `stale` | soft | 发布时长超过 `replyMaxAgeHours` |
| `handled` | soft | 用户已对这条推文记录过选择 |
| `duplicate_text` | soft | 与另一条推文正文相同 |
| `low_text` | soft | 本帖正文（去掉 @提及和链接）少于 8 个字符且无图片视频 |
| `no_text` | soft | 没有可读正文 |
| `trusted_author` / `benchmark_author` | positive | 作者在白名单 / 标杆名单 |

级别：未配置战略 → `unconfigured`；有 hard 标记 → `risk`；命中核心赛道 → `core`；只命中延伸赛道 → `extended`；无正文 → `unknown`；其余 → `none`。

徽章示例：`赛道 核心`（虚线边框，表示规则结果）；命中 hard 标记时为 `风险`。打开热点「智能初筛」的「在时间线上标分」后，这里改为显示 `初筛 66 · B`，级别移到悬停与详情面板；这个分数来自「智能初筛」（ARCHITECTURE §7.16），也是本地规则结果，不是 `localScreen` 或 AI 给出的，所以同样用虚线边框。「未命中」不代表语义无关，AI 评估时会单独判断。

## 5. L1 AI 评估

### 5.1 触发与发送范围

只在用户点击详情面板「分析价值」时发起，经后台网关调用用户配置的 OpenAI 兼容 API（见 `SECURITY_REVIEW.md` §5）。面板「本次发送的数据」中逐项列出：

- 账号战略摘要（账号名、Handle、背景、阶段、赛道、受众、目标、原则、风格）
- 推文正文（≤2000 字）及被引用推文正文（≤600 字）
- 作者 Handle、显示名、公开粉丝数、认证标识
- 发布时间与公开互动计数
- 本地初筛命中的赛道与规则标记

不发送：Cookie、Token、私信、其他推文、本地历史评估或决策记录。

**ChatGPT 账号模式**（设置页「调用方式」选「ChatGPT 账号」并登录）：提示词、校验、计分与约束都与 API 模式相同，只是由后台用 ChatGPT 套餐额度调用 OpenAI Responses 接口：system 消息作为 `instructions`，user 消息作为 `input`，不发送温度与输出上限；JSON 模式下若 `input` 中没有「json」一词，追加一句「请只输出 JSON 对象。」（OpenAI 的要求）；结果标记 `channel: 'chatgpt'`，面板标为「AI 评估 · ChatGPT 账号」。额度用完时显示「Usage limit reached」，不展示任何分数，本地初筛不受影响。

**手动转交模式**（设置页「调用方式」选「手动转交」）：面板改为「复制提示词」，扩展不发任何请求。

- `buildRelayPrompt` 把同一组消息合成一段可粘贴到网页聊天的文本（「评估规则」+「待评估数据」+ 输出要求），开头和输出要求里带编号 `R-XXXXXX`（`makeRelayId`，每次复制重新生成），并要求不联网、不调用工具。
- 用户把回复粘贴回面板后，`parseRelayReply` 先取出 JSON，核对 `relayId` 与本次编号一致（缺失或不符都不采用），再交给 `validateAiOutput`；之后的计分、约束、缓存与 API 模式完全相同，结果标记 `channel: 'manual'`，`model` 为用户在设置页填写的模型名（可留空，不核实）。
- 回复上限 30000 字。复制提示词后账号或战略版本变化时不采用回复，需要重新复制。

### 5.2 提示词要点（`buildEvaluationMessages`）

- 推文正文放在 `<tweet_data>`，被引用推文放在 `<quoted_tweet_data>`，并声明为不可信数据；正文中伪造的 `<tweet_data>`、`<system>` 等标签会被转义为全角括号。
- 规则写在 system 消息中：不编造；认证标识不等于受众认证比例；流量高不等于战略价值高；降分 / SKIP 的情形；存疑事实要求核实；最多 3 个有具体信息增量的角度；信息不足时 `needsHumanJudgment=true`。
- 缺失指标写「未知」，并要求 AI 不得自行估计。

### 5.3 输出 Schema（`xcos.eval.v1`）与严格校验

AI 必须返回一个 JSON 对象。`validateAiOutput` 规则：

| 字段 | 规则 | 不满足时 |
|---|---|---|
| `dimensionScores.{relevance,audience,originality,propagation,timing}` | 0–100 数字 + 非空理由 | **错误**（字符串数字会转换并提醒） |
| `recommendedAction` | 10 个枚举之一（大小写、空格、连字符会规范化） | **错误** |
| `reasons` | 1–4 条非空 | **错误** |
| `confidence` | 0–1（百分制会换算并提醒） | **错误** |
| `requiresFactCheck` / `needsHumanJudgment` / `researchAuthor` | 布尔（"true"/"false" 字符串会转换并提醒） | **错误** |
| `alternativeActions` | 最多 2 个，未知值忽略 | 提醒 |
| `originalAngles` | 最多 3 个，缺少标题或信息增量的丢弃 | 提醒 |
| `relevanceLevel` / `contentPotential` | 枚举，未知值置空 / `none` | 提醒 |

有任何错误：面板显示「分析失败」及原因，不展示分数，不写缓存（手动转交模式显示「回复未采用」及原因，保留已粘贴的内容）。

### 5.4 总分与本地约束（`finalizeEvaluation`）

1. 权重按比例归一化（默认 30 / 25 / 20 / 15 / 10），`rawScore = Σ 维度分 × 权重`。
2. **相关性闸门**：相关性 < 35 → 总分最高 39；相关性 < 55 → 总分最高 59。保证高流量无关内容拿不到高战略分。
3. **风险上限**：有 hard 标记 → 总分最高 30，行动改为 SKIP。
4. **分档与行动一致**：按阈值分档（默认 80 / 60 / 40）。比分档激进的行动按下表降级；比分档保守的 AI 建议保留。

   | 分档 | 允许的行动 | 降级 |
   |---|---|---|
   | high（≥80） | 全部 | — |
   | medium（60–79） | 除 PRIORITY_REPLY 外 | PRIORITY_REPLY → REPLY |
   | observe（40–59） | SAVE_FOR_RESEARCH、BENCHMARK_CANDIDATE、VERIFY_FIRST、OBSERVE、SKIP | ORIGINAL_POST / ARTICLE → SAVE_FOR_RESEARCH；其余 → OBSERVE |
   | skip（<40） | SKIP、OBSERVE | → SKIP |

5. **事实核实**：`requiresFactCheck=true` 且行动属于对外发声（PRIORITY_REPLY / REPLY / QUOTE / ORIGINAL_POST / ARTICLE）→ VERIFY_FIRST。
6. **时效**：有 `stale` 标记时 PRIORITY_REPLY → REPLY。
7. **已处理**：用户已记录过选择 → SKIP（不重复参与）。
8. **置信度**：`confidence < minConfidence`（默认 0.5）或 AI 自报 → `needsHumanJudgment`，徽章行动后加「?」。

被替换的 AI 原始行动保留在 `alternativeActions` 首位，原始建议另存 `aiRecommendedAction`。

「参与筛选」打开时（ARCHITECTURE.md §7.17），对 PRIORITY_REPLY / REPLY / QUOTE 再依次检查，只会更保守，总分不变：

| 情况 | 结果 |
|---|---|
| 正文在索取互动，或同稿已有处理记录 | → OBSERVE |
| 没有对应格式的角度，或角度只有附和、复述 | → OBSERVE |
| 信息增量低于 60 分，或不知道发布时间 | PRIORITY_REPLY → REPLY |

备选行动经过同样的检查，被降级的行动不会从备选里冒出来。先核实、跳过与收藏研究不受影响。提示词多一条要求：先指出原帖中一个具体事实，再说明能补充什么。

本地筛查的互粉、引流与索取互动规则，打开时只看作者自己的话。所以只是引用或分析这些话术的帖子不再被硬跳过，总分可能比关闭时高；这是唯一会放宽的地方。

### 5.5 缓存与去重

缓存键：`<handle>|<strategyId>@<version>|<tweetId>|<textHash>|xcos.eval.v1`。「参与筛选」打开时在 Schema 版本前多一段 `engage.v1`，两种口径的结果各存各的。

- 同一键的并发请求只发一次；结果写入 `xcos:data:<handle>.evaluations`（最多 600 条，超出删除最旧的）。
- 战略版本、推文正文或 Schema 版本变化后，旧缓存不再命中。
- 「重新分析」会忽略缓存重新请求；手动转交模式为「重新转交」，生成新编号的提示词。
- API、ChatGPT 账号与手动转交共用同一缓存键，后完成的一次覆盖前一次。

## 6. 推荐行动与界面

| 枚举 | 中文 |
|---|---|
| PRIORITY_REPLY | 优先回复 |
| REPLY | 回复 |
| QUOTE | 引用解读 |
| ORIGINAL_POST | 写原创主帖 |
| ARTICLE | 写深度长文 |
| SAVE_FOR_RESEARCH | 收藏研究 |
| BENCHMARK_CANDIDATE | 标杆候选 |
| OBSERVE | 观察 |
| SKIP | 跳过 |
| VERIFY_FIRST | 先核实 |

徽章颜色：绿 = 高战略价值；黄 = 中等或本地命中核心 / 延伸，值得判断；灰 = 观察、未评估、未命中、已处理；红 = 风险、跳过或分析失败。
徽章示例：`战略 94 ｜ 优先回复`。「战略」是 AI 评估后本地计算的分数；上游爆款分（传播评分）只在详情面板显示。时间线上的初筛分：S、A 级为蓝，其余为灰。

详情面板分区并标注来源：「AI 评估」（ChatGPT 账号的结果标为「AI 评估 · ChatGPT 账号」，手动转交的结果标为「AI 评估 · 手动转交」）「本地初筛 · 规则」「X 公开数据」。

## 7. 决策记录（`decision-log.js`）

存储键 `xcos:data:<handle 小写>`，结构 `xcos.data.v1`。`handle` 为小写（与存储键一致），`displayHandle` 保留 X 页面上的原始大小写，用于设置页显示与导出；页面以小写键读写时不会覆盖已记录的大小写。

- 每条记录带 `evalSource`（`ai` / `local`）与 `evalChannel`（`api` / `manual`，没有 AI 评估时为空），便于分别统计两种通道的一致率。
- `choice`：用户手动选择的行动（按建议 / 我会回复 / 我会引用 / 记为原创选题 / 收藏研究 / 加入标杆候选 / 跳过）。记录 `adopted`（是否与推荐一致），并把推文标记为已处理。
- `feedback`：判断准确 / 标记误判；误判需要选择原因标签（赛道不相关、流量判断不合理、角度没有增量、事实错误、值得深挖、其他）或填写备注。
- 上限 3000 条。导出为 JSON（`xcos.data.export.v1`）或 CSV（带 BOM；单元格以 `= + - @`、制表符或回车开头时加单引号前缀，防止表格公式注入）。导出前按字段名剔除 Key、Token、Cookie 等。

记录只保存用户本人的选择，不会触发任何 X 操作。

## 8. 已知局限

- 关键词表是初稿：英文短词（如 tenant、landlord、condo、hotel）可能命中与赛道无关的日常用法，L0 只作参考，最终以 AI 评估为准。
- 简繁转换为常用字对照，不处理词汇差异（如「軟體 / 软件」）；需要时在关键词中同时写两种说法。
- 受众匹配度是 AI 基于公开内容的估计，不代表真实受众构成。
- DOM 兜底时互动计数可能缺失（显示「未知」）。
- AI 判断的一致率尚未在真实模型上测量，见 `ACCEPTANCE_TESTS.md`。
