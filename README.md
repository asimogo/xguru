> [!IMPORTANT]
> **本分支 `creator-os` 是基于 XGuru 的个人自用二次开发版本「X Creator OS」，不是 XGuru / 蓝V大神 的官方版本，也不对外分发。**
> 扩展名称与工具栏图标已更换；上游源码继续遵循 AGPL-3.0，原作者的品牌与商店资产归原作者所有。
> 二开说明见 [docs/DEVELOPMENT_PLAN.md](docs/DEVELOPMENT_PLAN.md)、[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)、[docs/STRATEGY_ENGINE.md](docs/STRATEGY_ENGINE.md)、[docs/SECURITY_REVIEW.md](docs/SECURITY_REVIEW.md)、[docs/ACCEPTANCE_TESTS.md](docs/ACCEPTANCE_TESTS.md) 与 [CHANGELOG.md](CHANGELOG.md)。
> 本版本默认关闭上游的定时重放、自动巡检、一键发布与 X Grok，且不通过任何接口代发内容；XGuru Pro 云服务换成你自己的后端（可选，见 [sync-server](sync-server/README.md)）。
> 新增的「战略徽章」在信息流中做本地初筛；只有点击「分析价值」时才会调用你自己配置的 OpenAI 兼容 API，或用 ChatGPT 账号登录（Sign in with ChatGPT）使用 ChatGPT 套餐的额度；也可以选择「手动转交」：复制提示词到 ChatGPT 等聊天工具，再把回复粘贴回来，扩展不发任何 AI 请求。配置入口：扩展详情 →「扩展程序选项」。所有互动和发布都由你本人完成。

<div align="center">

<img src="docs/assets/hero-banner.png" alt="蓝V大神 XGuru 预览横幅" width="100%" />

# 蓝V大神 · XGuru

**刷 X 时直接看清：已经赚了多少、下一笔大概发多少、最近哪几篇最爆**

[![Chrome Web Store](https://img.shields.io/badge/Chrome%20Web%20Store-Install-1d9bf0?logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/pbnggceodeakkmobobkkghmcdcjcdolb)
[![Manifest V3](https://img.shields.io/badge/Manifest-V3-00ba7c)](#隐私与安全边界)
[![Zero Dependencies](https://img.shields.io/badge/Dependencies-Zero-536471)](#自己动手改一版Fork--开发)
[![License: AGPL-3.0](https://img.shields.io/badge/License-AGPL--3.0-f5b301)](LICENSE)

简体中文 | [English](README.en.md)

[界面实拍](#界面实拍) · [核心能力](#核心能力) · [安装使用](#安装使用) · [自己动手改一版](#自己动手改一版Fork--开发) · [隐私与边界](#隐私与安全边界) · [开源协议](#开源协议与品牌说明)

</div>

> 原生 JavaScript + Chrome Manifest V3 编写，无构建步骤、零第三方运行时依赖，所有数据仅保存在本机 `chrome.storage.local`。如果你觉得顺手，欢迎右上角点个 **Star ⭐**，或者直接 **Fork** 一份按自己的习惯改造。

## 界面实拍

<div align="center">
  <img src="docs/assets/preview-light-dark.png" alt="蓝V大神浅色中文与深色英文看板对比" width="88%" />
  <p><sub>浅色中文与深色英文看板：支持「已赚 / 整期预估」双层水位柱、14 天周期倒计时、爆款双榜与底栏一键跳转开源仓库</sub></p>
</div>

<table width="100%">
  <tr>
    <td width="50%" align="center">
      <img src="docs/assets/01-hero-earnings.png" alt="嵌入 X 主页右侧栏看板" width="100%" />
      <br /><sub><b>嵌入 X 右侧栏</b>：刷主页时直接查看累计发放、下期预估与近 7 天走势</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/assets/02-rpm-calibration.png" alt="个人历史实发单价反推" width="100%" />
      <br /><sub><b>个人单价反推</b>：用你自己的历史发放 ÷ 周二截止蓝V曝光，展开可看每一步算式</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/assets/03-top-posts-formula.png" alt="短帖与长文章 Top 5 爆款榜" width="100%" />
      <br /><sub><b>短帖与文章双榜</b>：7 天 / 30 天按曝光或互动率排序，自动总结共性特征</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/assets/04-share-card-templates.png" alt="一键生成晒数海报与 8 套情绪模板" width="100%" />
      <br /><sub><b>一键晒数海报</b>：内置 8 套情绪图标与文案模板，生成海报并直接填入 X 发帖框</sub>
    </td>
  </tr>
</table>

<div align="center">
  <img src="docs/assets/05-modes-privacy-progress.png" alt="收起胶囊、未达标冲刺进度与纯本地存储" width="88%" />
  <p><sub>同时覆盖未开通创作者的 90 天 50 万认证曝光冲刺倒计时、迷你收起胶囊与纯本地隐私模式</sub></p>
</div>

## 核心能力

| 模块 | 能帮你看清什么 |
| --- | --- |
| **已赚水位与整期预估** | 用你过往真实发放金额与对应周二截止窗口的蓝V曝光反推千次单价；周期柱子内直接用实心蓝色填充标出当前「已赚」，虚线框高度对应「整期预估」 |
| **14 天发放周期与蓝V占比** | 直观显示距离下次发放还有几天、本期蓝V曝光占总曝光比例（附 10% 行业均值刻度），以及今日实时曝光拆解 |
| **冲刺达标倒计时** | 尚未加入 Original Content Rewards 时，跟踪近 90 天认证曝光、认证粉丝进度，并按日均净增速推算预计达标天数 |
| **短帖与文章 Top 5** | 分别统计短帖和 X 长文章（7 天 / 30 天，按曝光或互动率），自动提炼带图率、高爆发布时段和回复曝光占比提醒 |
| **一键生成数据海报** | 生成含历史柱状图、本期蓝V占比、Top 3 与商店二维码的高清海报，配合 8 套创作者情绪模板直接发帖 |
| **仅在指定页面显示** | 仅在主页、探索、通知、历史、创作者后台、数据分析及本人主页等白名单路由展示面板，不遮挡私信、发文章或 Grok 对话页 |

## 安装使用

### 方式一：Chrome 应用商店安装（推荐）

前往 [Chrome 应用商店安装 蓝V大神（XGuru）](https://chromewebstore.google.com/detail/pbnggceodeakkmobobkkghmcdcjcdolb)。

> 注：新上架扩展在开启 Chrome「增强型安全浏览」时可能会看到默认提示，点击「继续安装」即可正常安装。

### 方式二：从 GitHub 拉取源码加载（适合自己改代码）

```bash
git clone https://github.com/mileson/xguru.git
```

1. 在 Chrome 地址栏打开 `chrome://extensions/` 并开启右上角 **开发者模式**。
2. 点击 **加载已解压的扩展程序**，直接选中克隆下来的 `xguru` 根目录（无需打包或编译）。
3. 在 X 上依次打开一次 [数据分析](https://x.com/i/account_analytics)（时间范围建议选 3 个月）、[数据分析 › 内容](https://x.com/i/account_analytics/content) 与 [原创内容奖励](https://x.com/i/jf/creators/original_content_rewards) 完成初始化，之后会自动静默保持同步。

## 自己动手改一版（Fork & 开发）

项目刻意保持纯原生 JS 结构（无 Webpack / Vite / React 构建链），改完代码后在 `chrome://extensions/` 点一下刷新就能立刻生效。如果你想调整估算规则、新增晒数模板或自定义显示页面：

1. 点击仓库右上角的 **Fork** 复制一份到自己的 GitHub。
2. 本地修改后运行内置测试和语法检查：

```bash
npm test    # 运行 Node 内置单元测试（zero dependencies）
npm run check   # 全量脚本语法检查
npm run pack    # 打出可上传或分发的 zip 包到 dist/
```

| 目录与文件 | 职责 |
| --- | --- |
| `manifest.json` | MV3 清单：仅申请 `storage`，`host_permissions` 只有 `x.com` / `twitter.com`，自定义 API 与云端同步的域名按需触发 `optional_host_permissions` |
| `src/page/net-tap.js` | MAIN world 只读拦截页面自身分析请求、时间线爆款数据与路由切换，支持跨天同源重放 |
| `src/core/parse.js` | 解析分析与收益页数据、Relay / classic 双协议适配与面板白名单路由判断 |
| `src/core/estimate.js` / `tz.js` | 周二截止窗口校准、单价区间估算、滚动 90 天预测与多时区统计切分 |
| `src/core/radar.js` / `benchmarks.js` | 24h 热点爆款流速徽章、对标账号库、风格样本采样与官方精选包导入 |
| `src/core/copilot.js` / `ai-brain.js` / `reply-guard.js` | 写作分身写稿提示词、三端 AI 引擎路由（X Grok / 可选 Pro / 自带 Key）与评论区智能回复 |
| `src/core/store.js` | `chrome.storage.local` 按账号隔离存储与串行合并 |
| `src/content/view.js` / `styles.js` | Shadow DOM 看板渲染、小精灵状态条、深浅色与中英文自适应 |
| `src/content/share.js` / `qr.js` | 海报 Canvas 绘制、二维码生成与发帖框一键填入 |
| `tests/*.test.js` | 解析、估算、流速、时区、回复、写作分身、Pro 状态与分享模块单元测试 |

如果这个小工具对你有帮助，欢迎 **Star ⭐** 支持一下，也欢迎提 Issue 或 PR 一起打磨。

## 隐私与安全边界

- **本地免费为主**：扩展仅声明 `storage` 权限，不申请 `tabs`、`cookies` 或 `<all_urls>`。所有免费核心能力（收益校准、达标追踪、流速雷达、对标库、X Grok 与自带 API Key 创作）全部在你的浏览器本机 `chrome.storage.local` 运行。
- **可选云端与外网连接**：本版本不连接 `xguru.org`；当你配置自己的第三方 OpenAI 兼容接口，或把云端同步连到自己的后端时，才会按需向 Chrome 申请对应站点的 `optional_host_permissions`。
- **非官方工具**：收益预估基于你本人的历史实发记录推算，实际结算以 X 官方为准。

## 开源协议与品牌说明

- **源码协议（GNU AGPLv3）**：本仓库代码基于 [GNU Affero General Public License v3.0](LICENSE)（`AGPL-3.0-only`）开源，欢迎个人免费使用、学习、Fork 和提交 PR。任何修改、分发或在线托管的衍生版本都必须以同一 AGPLv3 协议完整开源，禁止闭源套壳或私有化二次分发。
- **品牌与商店资产**：`蓝V大神`、`XGuru` 名称、图标资产（`icons/`）以及 Chrome 应用商店官方发布页面与物料归作者本人所有。第三方基于源码构建的分发版不得冒用上述名称、图标或假冒官方商店版本。
- **商业授权**：如需闭源使用、商业化定制或独立商业授权，请通过 X（[@Mileson07](https://x.com/Mileson07)）联系作者。
