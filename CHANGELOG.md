# Changelog · X Creator OS

本文件只记录 `creator-os` 分支相对上游 XGuru 的改动。上游改动见 https://github.com/mileson/xguru 。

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
