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
└───────────────────────────────────────────────────────────────┘
          │ chrome.runtime.sendMessage
          ▼
┌ 后台 Service Worker：background.js ┐   ┌ 扩展设置页（新增）：src/options/ ┐
│ 点击图标打开 x.com；AI 与 Pro 请求    │   │ 账号战略、AI、数据与隐私           │
└──────────────────────────────────────┘   └──────────────────────────────────┘
```

## 3. 现有模块职责

| 文件 | 职责 | 对 X Creator OS 的价值 |
|---|---|---|
| `src/core/parse.js` | 解析数据分析概览、内容列表、收益页文字、Grok 额度 | 复用（复盘阶段） |
| `src/core/estimate.js` | 达标进度、收益单价校准（只用本人发放记录）、爆款榜 | 复用（复盘阶段） |
| `src/core/tz.js` | 时区与自然日计算 | 复用 |
| `src/core/radar.js` | 从 GraphQL 响应提取推文、爆款分与流速、关键词画像、候选博主发现 | 复用爆款评分；**扩展** `extractTweetFacts`（保留未知值） |
| `src/core/benchmarks.js` | 标杆账号库、近期爆款、风格样本、分身包导入导出 | Phase 3 扩展 |
| `src/core/copilot.js` | 写稿提示词、草稿解析、推文 DOM 定位（`findFeedTweetTargets` 等）、线程上下文 | 复用 DOM 定位与正文提取 |
| `src/core/ai-brain.js` | AI 引擎注册与调度（Grok / Pro / 自定义 API） | **扩展** 网关工具函数（并发、重试、预算、JSON 提取） |
| `src/core/reply-guard.js` | 评论区未回复候选、批量回复提示词 | 保留；代发能力已关闭 |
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
| `acct:<handle 小写>` | `daily`（每日曝光/认证曝光）、`posts`（近 120 天帖子）、`postSnaps`、`todayTrace`、`ocr`（收益）、`radar`、`benchmarks`、`copilot`、`replyGuard`、`syncTemplates`/`radarTemplates`/`gqlTemplates`（请求模板，含 X 网页公开 Bearer，不含 Cookie）等 |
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
