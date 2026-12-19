# Changelog · X Creator OS

本文件只记录 `creator-os` 分支相对上游 XGuru 的改动。上游改动见 https://github.com/mileson/xguru 。

## [0.1.12-xcos.1] Phase 1 · 战略评估最小闭环

闭环：打开 X → 浏览时间线 → 点击推文的战略徽章 → 分析价值 → 查看战略评分、推荐行动和原创切入角度 → 手动选择或反馈。不会自动执行任何互动或发布。

### 新增
- 账号战略（`src/core/strategy.js`）：按 Handle 隔离的多账号配置，新建、编辑、复制、删除、JSON 导入导出；五个运营阶段（A–E）只能由用户选择；保存时版本号递增。
- 觀筑先生（@ArchAsset）预设：11 个核心赛道、10 个延伸赛道、受众、目标与原则；排除领域留空待用户补充。
- 中文关键词兼容（`src/core/text-match.js`）：简繁折叠、全半角、中文子串匹配、英文词边界、语言判断。
- L0 本地初筛（`src/core/content-judge.js`）：广告、垃圾引流、互关互推、诱导互动、排除领域、黑白名单、过期、重复、已处理、语言；只给级别，不给数字分。
- L1 AI 评估：仅在点击「分析价值」时调用；严格的 JSON Schema 校验；总分按权重（默认 30/25/20/15/10）本地计算，并应用相关性闸门、风险上限、分档与行动一致、事实核实、时效、已处理、置信度等约束，每次调整都展示给用户。
- 战略徽章与详情面板（`src/content/creator-os.js`、`src/content/xcos-view.js`）：「传播 ｜ 战略 ｜ 行动」双分显示；本地初筛、AI 评估、X 公开数据分区标注；最多 3 个原创切入角度（只能复制）；数据发送范围说明。
- 决策记录（`src/core/decision-log.js`、`src/core/xcos-store.js`）：评估缓存、手动选择、准确 / 误判反馈（带原因标签），JSON / CSV 导出，整体备份与清除。
- 后台 AI 网关（`background.js`、`ai-brain.js`）：Key 只由后台读取；超时、取消、并发上限、重试上限、每日预算、JSON 模式回退；按 Base URL 的 origin 申请可选权限。
- 扩展设置页：账号战略、内容评估（权重、阈值、时效、最低置信度、输出语言）、AI 模型、数据与隐私、决策记录。
- `radar.extractTweetFacts / extractTimelineFacts`：缺失指标保留为未知。
- `scripts/xcos-eval.js`：用自己的 API 在标注集上测量行动建议一致率。
- 测试：`tests/xcos-*.test.js` 新增 93 条；`tests/fixtures/xcos-acceptance-set.json` 40 条合成标注样本（草稿，待账号主人复核）。
- 文档：`docs/STRATEGY_ENGINE.md`、`docs/ACCEPTANCE_TESTS.md`；更新架构、安全审计与开发计划。

### 变更
- `manifest.json`：`version_name` 为 `0.1.12-xcos.1`；`optional_host_permissions` 新增 `https://*/*`（只在用户授权的 origin 上生效）；新增内容脚本。必需权限仍只有 `storage`。
- `main.js`：新增 5 处挂钩（账号切换、时间线 JSON、推文详情 JSON、信息流装饰、路由切换），异常不影响上游功能。
- 上游首次引导弹窗：关闭（「稍后再说」、✕、点击背景或 Esc）后记入 `xcos:onboardDismissed`，刷新和其他标签页都不再弹出。上游原来只记在内存中，每次刷新都会再弹出并挡住页面点击。
- OpenAI 兼容：OpenAI 官方接口默认用 `max_completion_tokens`（并为推理预留 6000 token 上限）；模型不接受 `max_tokens`、温度或 JSON 模式，或输出上限过大时，各自动调整一次后重发，并按「API 源 + 模型」记在 `xcos:aiCompat`，之后直接成功。OpenAI 的推理型模型因此可以使用；推理用尽输出额度时显示明确原因。AI 默认超时由 30 秒改为 60 秒。
- 决策记录页的账号名显示 X 上的原始大小写（如 `@ArchAsset`），导出文件名同样使用原始大小写。账号数据新增 `displayHandle` 字段记录原始写法，存储键仍为小写；旧数据从决策与评估记录的 `accountId` 找回，找不到时再用战略配置中的写法。
- 模型与请求参数由用户选择，不在代码里写死：
  - 设置页「获取模型列表」按已保存的 Base URL 与 Key 请求 `GET {Base URL}/models`，列出服务商返回的模型（按创建时间从新到旧）供选择，也可手动填写。只发送 Key，不发送推文数据，不计入每日预算；只允许扩展设置页发起（新消息 `xcos:ai-models`）。
  - 新增「高级请求参数」（默认自动）：推理强度 `reasoning_effort`（默认不发送）、输出上限参数（自动 / 固定 `max_completion_tokens` / 固定 `max_tokens`）、推理预留额度（0–32000，默认 6000）、温度参数（自动 / 不发送）。手动指定的项不会被自动调整，也不写入 `xcos:aiCompat`。模型不接受所选推理强度时明确报错，不擅自改值。
  - 设置页显示当前 API 源 + 模型已自动记住的调整，可一键清除（新消息 `xcos:ai-compat-reset`）。
- 手动转交模式（用 ChatGPT 订阅，不调用 API）：设置页「AI 模型 → 调用方式」选「手动转交」后，推文面板的「分析价值」换成「复制提示词」：
  - 提示词与 API 模式发送的内容相同（评估规则 + 账号战略摘要 + 隔离的推文数据），附一个编号 `R-XXXXXX`；用户自己粘贴到 ChatGPT 等聊天工具，再把回复粘贴回面板。
  - 粘贴的回复按不可信数据处理：必须带回本次编号（编号不符或缺失不采用），再经过与 API 模式相同的结构校验、本地计分与规则约束；复制提示词后账号或战略变化时不采用。
  - 扩展不发任何 AI 请求、不需要 Key、不占每日预算；该模式下后台拒绝 `xcos:ai-chat` 与 `xcos:ai-models`（`manual_mode`）。
  - 评估记录新增 `channel`（`api` / `manual`），可选记录用户填写的模型名（`ai.relayModelLabel`，不核实）；决策记录与 CSV 新增「评估通道」。
- 上游「清空数据」（`store.clearAll`）：只删除上游数据（账号数据、设置、上游 Key 与 Pro Token、诊断日志等），保留所有 `xcos:` 前缀的 X Creator OS 数据（账号战略、评估与决策记录、AI 设置与 Key、安全配置、首次引导关闭记录）。原来调用 `chrome.storage.local.clear()` 会把它们一并删除。确认框写明保留范围；X Creator OS 数据在扩展设置页「数据与隐私」单独导出或清除。

### 未完成 / 已知问题
- 标注集一致率（≥80% 目标）尚未在真实模型上测量；标签为开发者草稿。
- 尚未在真实 x.com 上做手动验收；端到端检查是在模拟页面上完成的。
- 关键词为初稿，英文短词可能误命中；简繁转换不处理词汇差异。
- API Key 明文存放在扩展存储中。
- 首次引导弹窗关闭后，上游会显示一次聚光引导（暗色遮罩，会挡住点击）；按 Esc 或点击遮罩关闭后，上游按账号记住，不再出现。

## [0.1.12-xcos.0] Phase 0 · 审计与安全基线

基线：XGuru v0.1.12（`500d1f69a46047c90e918ec7aabb0cb0f954c774`），基线测试 125/125 通过。

### 新增
- `docs/SECURITY_REVIEW.md`、`docs/ARCHITECTURE.md`、`docs/DEVELOPMENT_PLAN.md`：源码审计、架构说明与分阶段方案。
- `src/core/safety.js`：X Creator OS 全局配置与安全策略层（`xcos:config`），配置加载前按关闭处理。
- 扩展设置页 `src/options/`：「数据与隐私」中逐项开关上游高风险功能。
- 独立名称「X Creator OS」与工具栏图标 `icons/xcos/*`（由 `scripts/make-xcos-icons.js` 生成）。
- `tests/xcos-safety.test.js`。

### 变更（默认关闭的上游行为）
- 数据分析定时重放、首页时间线定时重放、标杆账号定时拉取、评论区自动巡检与自动 AI 起草、小精灵自动弹出、爆款公式自动 AI 解读：默认关闭，手动操作不受影响。
- 「一键 X 发布 / 一键回复」与海报「一键 X 发布」：默认隐藏，只保留「填入」，由用户本人点击 X 的发布按钮。
- X Grok 引擎与 Grok 额度查询：默认关闭。
- XGuru Pro 云服务（xguru.org）：默认关闭，后台独立校验。

### 移除能力
- 通过内部接口 `CreateTweet` 代发回复：在 `net-tap.js` 以构建常量 `ALLOW_API_POSTING = false` 永久关闭；评论巡检的批量发送只保存跳过 / 拉黑结果。

### 已知遗留
- 上游面板内部仍显示「蓝V大神」文案与原 Logo。
- 用户手动触发的上游同步仍会读取 `ct0` 并生成请求签名。
