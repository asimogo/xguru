# X Creator OS · 安全与隐私审计

> 适用范围：基于 XGuru v0.1.12（上游 `mileson/xguru`，基准 Commit `500d1f69a46047c90e918ec7aabb0cb0f954c774`）的个人二开分支 `creator-os`。
> 审计方式：逐文件阅读源码（manifest、background、三个 MAIN world 脚本、全部 core 模块、main.js 中所有网络触发点与定时器），未做动态抓包。
> 结论按「上游现状 → 风险 → X Creator OS 的处理」组织。处理状态以本文件最新版本为准。

## 1. 威胁模型

本工具运行在用户的 **个人主账号** 上，最重要的资产是账号本身（不被限流、不被判定为自动化、不被冒名发帖），其次是本地运营数据与 AI API Key。

需要防范的情况：

1. 插件替用户发帖、回复或点击 X 原生按钮，导致非本人意愿的公开行为。
2. 插件在用户不知情时，以用户登录态高频调用 X 内部接口，触发风控或限流。
3. 运营数据、推文内容或 API Key 被发送到用户未明确授权的第三方。
4. 推文正文中的恶意文本（提示词注入）操纵 AI 评估结果。
5. 本地数据不可导出、不可清除，或导出文件意外包含凭证。

不在本工具防护范围内的情况：x.com 页面自身被攻破（XSS）、恶意浏览器扩展、本机被入侵。

## 2. Manifest 权限审计

| 项 | 上游 v0.1.12 | 评估 | X Creator OS |
|---|---|---|---|
| `permissions: storage` | 有 | 必需 | 保留 |
| `host_permissions: x.com / twitter.com` | 有 | 必需（内容脚本 + 同源请求） | 保留 |
| `host_permissions: xguru.org` | 有 | 仅 Pro 商业服务使用 | 保留权限，但由安全策略默认阻断所有 xguru.org 请求（见 §5）。后续可移入 optional |
| `optional_host_permissions`：7 个 AI 服务商域名 + localhost | 有 | 仅用户自定义 API 时按需申请 | 保留，并新增 `https://*/*` 作为 **可选** 权限（Phase 1 已实现）：用户在设置页点「保存并授权」时只为该 Base URL 的 origin 申请；后台每次调用前用 `chrome.permissions.contains` 复核，未授权则拒绝 |
| `content_scripts` MAIN world：`xct-signer.js`、`net-tap.js`、`grok-client.js` | 有 | 见 §4 高风险项 | 保留被动采集；主动能力受策略约束 |
| `web_accessible_resources` | 图标与分享卡素材 | 低风险 | 保留 |
| `options_ui` | 无 | — | 新增扩展设置页（运行在扩展自身源，不在 x.com 页面内） |

没有 `cookies`、`tabs`、`scripting`、`webRequest`、`<all_urls>` 等权限。

## 3. 网络请求清单（上游行为）

| # | 请求 | 代码位置 | 触发方式 | 上游默认 |
|---|---|---|---|---|
| N1 | 被动读取 X 页面自身请求的响应（数据分析、时间线、推文详情、通知） | `net-tap.js` 包装 `fetch`/`XMLHttpRequest` | 用户正常浏览 | 开启 |
| N2 | 重放数据分析只读查询（`accountOverviewDailyQuery`、`contentPageQuery`、OCR 收益接口） | `main.js` `checkAutoSync`/`triggerSync`，`net-tap.js` SYNC_REQ | 每 30 秒检查，页面可见时每 3 分钟一次 | **强制开启**（`store.js` `loadSettings` 把 `autoSync` 写死为 `true`） |
| N3 | 拉取本人文章标题（`UserArticlesTweets`） | `maybeFetchArticleTitles` | 识别账号后 / 手动同步后，有缺失标题时 | 开启 |
| N4 | 重放首页时间线（`HomeTimeline`） | `checkRadarAutoSync` | 页面可见时每 15 分钟 | 开启（已捕获模板后） |
| N5 | 拉取标杆账号资料与推文（`UserByScreenName` + `UserTweets`） | `checkBenchmarkAutoSync` | 每 10 分钟挑最多 2 个超过 1 小时未更新的账号 | 开启（有标杆账号时） |
| N6 | 评论区巡检：`/i/api/2/notifications/mentions.json`、`NotificationsTimeline`，并对每个候选再请求 `TweetDetail`，随后 **自动调用 AI 批量起草回复** | `checkReplyGuardAutoScan` → `runReplyGuardScan` | 在首页 / 通知页每 15 分钟 | 开启（`replyGuardAutoPeek: true`） |
| N7 | **通过内部接口 `CreateTweet` 发送回复** | `net-tap.js` RG_SEND_REQ，`main.js` `executeBatchReplySend` | 用户在巡检弹窗点击批量发送，逐条间隔 2.5–4.5 秒 | 功能可用 |
| N8 | **自动点击 X 原生「发布 / 回复」按钮** | `share.js` `fillComposerText` / `postToX`（`autoPublish: true`） | 用户点击「一键 X 发布」「一键回复」 | 功能可用 |
| N9 | Grok 对话（`grok.x.com/2/grok/add_response.json`） | `grok-client.js` | 默认 AI 引擎为 X Grok；写稿、拆解、公式解读、巡检起草均会调用 | 默认引擎 |
| N10 | Grok 额度（GraphQL `grokAccountJwtQuery` + `grok.com` gRPC） | `grok-client.js` `fetchGrokQuota` | 打开小精灵、设置页、生成成功后 | 开启 |
| N11 | 拉取 `https://x.com/` 首页 HTML，借用 X 自身 webpack 运行时生成 `x-client-transaction-id` | `xct-signer.js` | 首次需要签名时（Grok、重放请求） | 开启 |
| N12 | 爆款公式 AI 自动解读 | `maybeRefreshTopFormula` | 识别账号、数据更新、切换面板等时机自动触发 | 开启 |
| N13 | xguru.org：Pro 状态、云端备份上传/拉取、托管 AI、官方包列表、公开包预览 | `background.js` | 配置 Pro Token 后自动备份；打开官方包时预览 | Pro 用户自动 |
| N14 | 用户自定义 OpenAI 兼容 API `${baseUrl}/chat/completions` | `background.js` `callOpenAiCompat` | 选择自定义 API 后的各类 AI 调用 | 用户配置后 |

被动采集（N1）不会产生额外请求。N2–N6 会以用户登录态额外请求 X 内部接口；N7、N8 会产生公开行为。

## 4. 风险发现

严重度按「对个人主账号的影响 × 发生条件」评估。

### H1 · 插件内置 API 代发回复（N7）——高

- `net-tap.js` 在 MAIN world 监听 `xguru:reply-guard-send-req`，收到后用当前登录态调用 GraphQL `CreateTweet` 发布回复，绕过 X 原生编辑器与发布按钮。
- 消息通道没有鉴权：任何能在 x.com 页面执行脚本的代码都能投递该消息。（实事求是地说，能在页面执行脚本的代码本来就能直接调用该接口，所以它不是额外的权限提升；主要问题是 **插件本身提供了批量程序化发帖能力**。）
- 违反任务书 §2.8–2.10「所有真实发布及互动行为由用户本人完成」「不以批量互动为目标」。

**处理**：在 `net-tap.js` 以构建常量 `ALLOW_API_POSTING = false` 关闭该分支，页面脚本和设置都无法打开；巡检弹窗的批量发送只保存跳过/拉黑决定，并提示用户到原帖手动回复。

### H2 · 自动点击原生发布按钮（N8）——高

- 「一键 X 发布」「一键回复」会把文本填入编辑器后，由插件点击 X 的发布按钮。
- 虽然由用户点击插件按钮触发，但最终的发布动作不是用户本人在 X 界面上完成的，与任务书 §10「不触发发布」「不得拦截或接管 X 的原生发布按钮」冲突。

**处理**：安全策略 `autoPublishClick` 默认关闭。关闭时隐藏「一键发布 / 一键回复」按钮，分享卡的发布按钮退化为「填入到 X」；保留「填入」能力，由用户亲自检查并点击发布。

### H3 · 默认开启的后台重放与自动巡检（N2、N4、N5、N6、N12）——高

- 页面可见期间，插件会周期性地以用户登录态重放内部接口：数据分析每 3 分钟、首页时间线每 15 分钟、标杆账号每 10 分钟、通知与推文详情每 15 分钟。其中 `autoSync` 被 `loadSettings` 强制改写为 `true`，用户无法关闭。
- 评论巡检和爆款公式会在用户未操作时自动调用 AI（默认是 X Grok）。
- 违反任务书 §18.5「禁止默认启用未经用户明确授权的自动巡检、批量回复和后台拉取功能」。

**处理**：新增安全策略层 `src/core/safety.js`，以下开关全部默认关闭，并在设置页「数据与隐私」中逐项说明后由用户自行开启：

| 策略开关 | 控制的上游行为 |
|---|---|
| `autoAnalyticsSync` | N2 数据分析定时重放（手动「同步」按钮与访问分析页时的被动采集不受影响） |
| `autoRadarSync` | N4 首页时间线定时重放（被动采集不受影响） |
| `autoBenchmarkSync` | N5 标杆账号定时拉取（在标杆页手动拉取不受影响） |
| `autoReplyGuardScan` | N6 评论区自动巡检及其自动 AI 起草（手动打开巡检不受影响） |
| `copilotAutoPeek` | 小精灵自动弹出（及其附带的 Grok 额度请求） |
| `autoTopFormula` | N12 爆款公式自动 AI 解读（手动点击刷新不受影响） |

### H4 · 借用 X 内部签名与 Grok 内部接口（N9、N10、N11）——高

- `xct-signer.js` 加载 X 的 `ondemand.s` 模块生成 `x-client-transaction-id`，用于 Grok 和各类重放请求。`grok-client.js` 读取 `ct0` Cookie 作为 CSRF 头，以用户会话调用 Grok 内部接口并查询额度。
- 这类调用属于平台反自动化校验的敏感区域；任务书 §18.8 要求不 **新增** 此类能力，§18.6 要求不读取 Cookie。上游已有，不在本次新增范围内，但需默认收紧。

**处理**：安全策略 `xGrok` 默认关闭。关闭时，上游 AI 功能在选择 X Grok 引擎时会返回明确提示（改用自定义 API 或手动开启），Grok 额度查询也不再发起。X Creator OS 新增的战略评估 **不使用** Grok，只使用用户自带 Key 的 OpenAI 兼容 API，并且不读取任何 Cookie。手动同步、手动拉取标杆等上游功能仍会读取 `ct0` 并使用签名，这一点在设置页中明确告知。

### M1 · 上游 Pro 商业服务（N13）——中

- 配置 Pro Token 后，插件会自动把标杆账号库、分身包等数据备份到 `xguru.org`；打开官方包时还会访问公开预览接口。
- 违反任务书 §18.4「不自动连接上游 Pro 商业服务」。

**处理**：安全策略 `proCloud` 默认关闭；关闭时 `background.js` 拒绝所有 `xguru:pro-*` 与 `xguru:packs-preview` 消息，`main.js` 不再安排自动云同步。

### M2 · MAIN world ↔ 内容脚本消息通道未鉴权——中

- `xguru:capture`、`xguru:timeline-capture` 等消息只校验 `ev.source === window`，页面脚本可以伪造采集数据（数据投毒）。
- 影响：伪造的推文文本、指标可能进入本地缓存和 AI 评估输入。

**处理（Phase 1，已实现）**：不改动上游通道。X Creator OS 把所有推文数据（无论来自 GraphQL 还是 DOM）都视为不可信输入：提示词中以分隔块包裹并声明不可信，AI 输出经过 Schema 与数值校验，最终分数由本地规则计算与约束（见 `STRATEGY_ENGINE.md`）。

### M3 · AI API Key 存储——中

- 上游把 Key 明文存于 `chrome.storage.local.xguruAiKey`，由内容脚本（隔离环境）读取后，随消息传给后台。没有注入 MAIN world，诊断日志也会过滤 `token/auth/secret` 等字段，这部分是合格的。
- 扩展存储没有加密；能访问扩展存储的扩展上下文都能读取。

**处理（Phase 1，已实现）**：X Creator OS 使用独立键 `xcos:aiKey`，**只由后台 Service Worker 读取**，内容脚本和页面脚本都拿不到；设置页只写入、不回显（是否已保存 Key 由后台以布尔值告知）。所有导出功能均使用白名单字段构建，并按字段名再剔除一次 Key / Token / Cookie 等；备份文件不含 Key。Key 仍以明文存放在扩展存储中（Chrome 不提供扩展级加密），列入 §6。上游自身的 `xguruAiKey` 机制未改动。

### L1 · 未经核实的「行业均值」常量——低（数据诚实性）

- `view.js` 中 `AVG_V_SHARE = 0.1` 以「与行业均值相比」的形式展示认证曝光占比，来源不明。
- 收益单价由用户自己的历史发放记录校准（`estimate.js`），没有使用第三方单价，这一点符合 §17。

**处理**：Phase 1 不改动，列入 Phase 5「数据口径核查」。

### L2 · 推文解析把「未知」记成 0——低（数据诚实性）

- `radar.extractTweetResult` 会丢弃浏览量未知的推文，粉丝数缺失时记为 0。对流速徽章没有问题，但不适合战略评估。

**处理（Phase 1，已实现）**：在 `radar.js` 中新增 `extractTweetFacts / extractTimelineFacts`，浏览量、粉丝数、认证状态、语言等缺失时保留 `null`，界面与提示词显示「未知」；原函数行为不变。

### L3 · 品牌——低

- README 声明「蓝V大神」「XGuru」名称与 `icons/` 资产归原作者所有，衍生分发版不得冒用。

**处理**：扩展名称改为 X Creator OS，工具栏图标改为独立生成的 `icons/xcos/*`，README 顶部注明为非官方个人二开版本。上游面板内部仍有「蓝V大神」文案与原 Logo（属于沿用的上游功能界面），列为已知遗留项；本版本不对外分发。

### 信息项

- `settings` 在 `main.js` 的 `storage.onChanged` 中未经过 `loadSettings` 的清洗，属于上游的小问题，不影响安全。
- 上游诊断日志导出只包含状态字段，已核对 `log.js` 的过滤规则。
- 预置标杆头像来自 `pbs.twimg.com`（X 自己的 CDN）。

## 5. X Creator OS 新增部分的安全设计

> 状态：Phase 1 已全部实现，对应测试见 `ACCEPTANCE_TESTS.md` §3。

1. **不发帖、不互动**：新增代码中没有任何点赞、关注、转发、回复、发帖或点击 X 原生按钮的逻辑。「复制切入角度」只写剪贴板。
2. **AI 按需调用**：新增 AI 功能有总开关（默认关闭）；只有用户点击「分析价值」时才发请求，没有任何后台批量调用。
3. **调用约束**：后台网关统一处理超时（5–120 秒）、并发上限（1–4）、单次取消、失败重试上限（0–2 次，只重试超时、网络错误、408 / 409 / 425 / 429 与 500 / 502 / 503 / 504）与每日调用预算（重试也计数）；同一缓存键的请求会去重并缓存。
   - 后台只处理本扩展发出、且来源为 x.com 页面或本扩展页面的消息；消息只允许 system / user 角色，最多 6 条，总长 ≤24000 字。
   - 请求前依次检查 X Creator OS 开关、AI 开关、Base URL 与模型、域名授权、预算，任何一项不满足都返回明确的错误代码。
   - 模型不接受某个请求参数（`max_tokens`、温度、JSON 模式）或输出上限过大时，各调整一次后重发；每次重发都计入预算。调整结果按「API 源 + 模型」存在 `xcos:aiCompat`，只含参数开关，不含 Key 或请求内容。用户手动指定的参数（推理强度、输出上限参数、温度）不会被自动改动。
   - 「获取模型列表」（`xcos:ai-models`）只能由扩展设置页发起，同样要求总开关、AI 开关与域名授权；只向已授权的 Base URL 发送 `GET /models` 和 Key，不含任何推文或运营数据；返回内容只取模型 id、创建时间与所有者字段，按文本写入下拉框。
4. **数据发送范围**：只发送被分析推文的正文、作者公开信息、公开互动指标、本地初筛结果，以及当前账号战略摘要。不发送 Cookie、Token、私信、他人数据或本地历史数据。
5. **提示词注入防护**：推文内容放在 `<tweet_data>` 分隔块中并声明为不可信数据；分隔符被转义；AI 输出只接受符合 Schema 的 JSON；总分由本地按权重重新计算，并受相关性闸门等本地规则约束。
6. **失败可见**：AI 失败、超时、校验不通过时显示具体原因，不展示任何结果，也不把本地初筛伪装成 AI 结论。
7. **本地优先**：所有新增数据存在 `chrome.storage.local`，按账号 handle 分区；设置页提供导出、清除功能；没有遥测。上游面板的「清空数据」只删除上游数据，不会误删 X Creator OS 的战略、决策记录与 AI 设置（原来的 `storage.clear()` 会一并删除）。
8. **一键关闭**：设置页可以一键关闭全部新增 AI 功能（后台同时拒绝请求），或关闭 X Creator OS 的页内界面（徽章全部移除）。
9. **页面隔离**：详情面板使用 closed Shadow DOM；AI 返回的所有文本经转义后渲染；`creator-os.js` 不使用 `window.postMessage`、不发网络请求、不读取 Key（有静态测试）。
10. **手动转交**：选择该调用方式后，扩展不发任何 AI 请求（后台对 `xcos:ai-chat`、`xcos:ai-models` 返回 `manual_mode`），也不需要 Key。
    - 提示词只写入剪贴板，内容与 API 模式发送的相同；由用户自己粘贴到聊天工具，面板与设置页都写明「你粘贴到哪个服务，数据就交给谁」。「打开 ChatGPT」只是普通链接（`rel="noopener noreferrer"`），扩展不读取、不注入 chatgpt.com。
    - 粘贴回来的回复按不可信数据处理：上限 30000 字；必须带回本次编号；通过与 API 模式相同的 Schema 校验；总分与约束由本地计算；所有文本转义后渲染。编号防止把另一条推文的回复误用到当前推文。
    - 不采用的做法：复用其他程序（如 Codex CLI）的 ChatGPT 登录凭证、调用 chatgpt.com 网页内部接口。两者都属于绕过平台授权，违反任务书 §18。
11. **ChatGPT 账号（Sign in with ChatGPT）**：按 OpenAI 官方的开源应用令牌共享文档实现，是 OpenAI 提供的正式授权方式，不同于上一条列出的两种做法。
    - 权限：登录需要 `https://auth.openai.com/*`、`https://api.openai.com/*`、`http://127.0.0.1/*`，均为可选权限（manifest 中已有，未新增），在用户点击「Continue with ChatGPT」的同步阶段申请；必需权限仍只有 `storage`，没有新增 `tabs`、`identity`、`webRequest`。
    - 授权：PKCE（S256）+ 32 字节随机 state 与 nonce；state 常量时间比较；回调的 `iss` 必须是 `https://auth.openai.com`；新注册必须带回签发的 `client_id`，已注册时不得换成另一个；同一本机标识下换成另一个账号时拒绝。授权网址中没有 verifier。
    - 回调读取（与文档不同的做法）：文档要求本机程序在 `127.0.0.1` 监听回调，浏览器扩展做不到。改为在登录标签页跳转到回调地址时，由发起登录的设置页读取网址交给后台（登录时需保持设置页打开）。扩展只有 `127.0.0.1` 的主机权限，因此读不到其他标签页的网址；后台只处理端口与路径都和进行中的登录一致的网址，并核对 state。后台本身不监听标签页事件，不会因用户浏览网页而被唤醒。授权码在本机地址栏与历史记录中短暂出现，但没有 PKCE verifier 无法使用，且只能用一次。
    - ID 令牌：只信任固定的 JWKS 地址；要求 RS256、带 `kid`、RSA ≥2048 位、指数为奇数且 ≥3；核对签名、`iss`、`aud`（多受众时 `azp`）、`exp` / `iat`（5 秒误差）、`nonce`、`sub`、`sid`；邮箱只有 `email_verified === true` 才视为已验证。校验失败时不保存任何令牌，也不保存账号 `sub` 与邮箱；只有首次注册时签发的 `client_id` 会在核对 state 后先记下（这是公开的应用注册编号，不是凭证），以免下次登录再注册出新的一条。
    - 令牌保存（与文档不同的做法）：文档建议令牌不进浏览器存储。MV3 后台会被浏览器随时挂起，只放在变量里无法维持登录，因此改为 `chrome.storage.session`：只在内存、不写硬盘，关闭浏览器、重新加载或更新扩展时清除，默认只有扩展自身页面能读（x.com 的内容脚本读不到，有静态测试与端到端检查）。令牌不进日志、备份、导出文件或任何消息返回值；设置页与状态接口只看到「是否登录、到期时间」。代价是每次重启浏览器都要重新登录，每次登录 OpenAI 都发通知邮件，「已连接应用」里也会多出一条（旧的需用户在 ChatGPT 设置中手动断开）。
    - 记住登录（用户可选，默认关闭；进一步偏离文档）：打开后续期令牌连同 `client_id`、`sub`、授权范围存入 `chrome.storage.local` 的 `xcos:chatgptSaved`，访问令牌与 ID 令牌仍只在内存。这样令牌会写入硬盘，且 `chrome.storage.local` 对本扩展的内容脚本开放（本扩展的内容脚本与页面脚本不引用该键，有静态测试；x.com 网页自身的脚本读不到），风险等级与 `xcos:aiKey` 相同。缓解：打开前确认框写明保存位置与偏离 OpenAI 建议；不进入备份、导出、日志或消息返回值；刷新令牌轮换时立即覆盖；关闭开关时立即删除；退出登录与「换用其他账号」先吊销再删除；续期被明确拒绝时删除；开关关闭而本机仍有残留时读取即删除。
    - 刷新：到期前 2 分钟内刷新，同一时间只刷新一次（刷新令牌会轮换，并发刷新会被判为重复使用）；`invalid_grant` 等终止性错误清除令牌并要求重新登录；网络或服务端临时错误不删除令牌。
    - 退出：吊销刷新令牌（会话中的与「记住登录」保存的；网络或服务端错误时各最多 3 次），无论结果如何都清除内存与本机保存的令牌，并如实提示是否已确认吊销。吊销地址与 OpenAI `openid-configuration` 中的 `revocation_endpoint` 一致（2026-12-20 核对）。吊销不会删除 ChatGPT 设置中已注册的应用（OpenAI 文档；2026-12-20 实测：吊销请求返回成功，记录仍在），界面如实说明，彻底断开由用户在 ChatGPT 设置中操作。未登录时可「重新注册应用」，忘记本机保存的 `client_id`。
    - 调用：只调用 `POST /v1/responses` 与 `GET /v1/models`；`store=false`；不发送文档列为不支持的字段；额度用完不重试，也不悄悄改用 API Key 或其他计费方式（有测试）；账号不符合条件时本次会话内不再请求，也不反复要求登录。数据发送范围与 API 模式相同，面板写明发送给 OpenAI。
    - 不采用：复用 Codex CLI 等其他程序的 ChatGPT 凭证、调用 chatgpt.com 网页内部接口、在 x.com 页面中加载登录模块。
12. **复制而非发布**：原创角度只提供「复制」按钮（写入剪贴板）；不生成完整推文，不填入编辑器。

## 6. 遗留风险

- 用户手动开启的上游功能（手动同步、手动拉取标杆、手动巡检、X Grok）仍会以登录态调用内部接口并生成签名，频率由用户的操作决定。
- 页面脚本可以伪造推文数据，影响评估输入（见 M2）。
- 自定义 AI 服务商会收到被分析推文的内容，需由用户自行选择可信的服务商。
- 多个 x.com 标签页同时写入同一账号数据时，存在后写覆盖的可能（概率低，且只影响评估缓存与决策记录）。
- `xcos:aiKey` 明文存放在 `chrome.storage.local`；能访问本扩展存储的上下文（本扩展的后台、设置页，以及本机上的其他攻击面）可以读取。
- ChatGPT 账号模式的两处做法与 OpenAI 文档不同（读取登录标签页网址代替本机监听；令牌放在内存会话存储），2026-12-20 已用真实账号完成登录与一次调用，说明 OpenAI 目前接受这种接入；OpenAI 的文档面向开源本机应用，今后是否继续允许以其条款为准。退出吊销已用真实账号验证（OpenAI 返回成功）；用续期令牌换取新访问令牌已用真实账号验证（打开「记住登录」后重启浏览器）；同一会话中到期前的自动刷新尚未实测。
- 打开 ChatGPT 账号的「记住登录」后，续期令牌明文存放在 `chrome.storage.local`（与 `xcos:aiKey` 相同的风险）；拿到它的人可以在吊销前以该账号的 ChatGPT 套餐额度调用模型。默认关闭；不打开时，扩展丢失内存中的令牌（关闭浏览器、重新加载扩展）不会通知 OpenAI 吊销，旧授权会留在 ChatGPT 设置的「已连接应用」中，需用户手动断开。
- 可选权限 `https://*/*` 是为支持任意自建服务商；实际只在用户授权的 origin 上生效，但 Chrome 扩展详情页会显示该可选权限。
- 上游首次引导弹窗与聚光引导打开时会挡住页面点击。X Creator OS 已把首次引导弹窗的关闭状态持久化（`xcos:onboardDismissed`）；聚光引导由上游按账号记住。两者各关闭一次后不再出现。
