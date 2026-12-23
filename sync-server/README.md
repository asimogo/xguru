# 云端同步服务

X Creator OS 的自建同步服务，给一个人的几台电脑用。NestJS + PostgreSQL，跑在群晖 NAS 或任何能运行 Docker 的机器上，经 Cloudflare 隧道访问。

```
浏览器扩展 ──HTTPS──> Cloudflare 隧道 ──> 本服务（容器）──> PostgreSQL
```

- 数据以各台电脑为准。NAS 关机、断网时扩展照常使用，改动记在本机，恢复后自动补送。
- 没有连接码的请求一律拒绝。服务器上只有访问令牌的 SHA-256，没有连接码。
- API Key、AI 接口地址与安全开关在浏览器里加密后才送出，服务器看不到也改不了（Key 默认不同步）。其余内容是明文：能登录数据库的人看得到，经过隧道时 Cloudflare 也能看到。
- 改掉或删掉的内容留有旧版本：每一项最多 30 份、180 天，可在扩展设置页撤销。

## 安装

需要：Docker（群晖是 Container Manager）、一个 PostgreSQL 13 以上、一个已经接上 Cloudflare 隧道的域名。

1. **建一个单独的数据库和用户**，不与其他应用共用。用管理员账号连上 PostgreSQL 执行：

   ```sql
   create user xcos_sync with password '换成自己定的密码';
   create database xcos_sync owner xcos_sync;
   revoke connect on database xcos_sync from public;
   ```

   表会在服务第一次启动时自动建立。

2. **生成连接码**。打开扩展设置页「云端同步」，在「还没有连接码？」里填以后要用的地址（如 `https://sync.example.com`），点「生成连接码」。连接码存进密码管理器，也可以点「下载连接码」存成文件（文件没有加密，不要放进这个文件夹或公开的地方）；`SYNC_TOKEN_HASH=…` 那一行下一步要用。

3. **启动服务**。把这个文件夹放到 NAS 上，将 `.env.example` 复制成 `.env` 并填好，然后在 Container Manager 里「项目 → 新增」选这个文件夹，或执行：

   ```sh
   docker compose up -d --build
   curl http://127.0.0.1:8787/health     # {"ok":true,"service":"xcos-sync"}
   ```

4. **接上隧道**，二选一。不要给这个子域名加 Cloudflare Access 登录或人机验证，扩展过不去。
   - 给本服务单独建一条：在 Cloudflare 后台新建隧道，公开的主机名指向 `http://api:3000`；把隧道的令牌填进 `.env` 的 `TUNNEL_TOKEN`，并填 `COMPOSE_PROFILES=tunnel`，再执行一次 `docker compose up -d`。
   - 用已有的隧道：隧道容器用 host 网络时，加一个子域名指向 `http://localhost:8787`。

5. **连接**。回到扩展设置页，填连接码，点「连接」。其他电脑填同一个连接码。

## 日常

| 要做的事 | 做法 |
|---|---|
| 更新服务 | 换成新的文件夹（保留 `.env`），`docker compose up -d --build` |
| 备份 | `pg_dump xcos_sync`。从旧备份恢复后，各台电脑会在下次点「立即同步」时把较新的内容补送上来 |
| 换连接码 | 在扩展里断开，重新生成，把新的 `SYNC_TOKEN_HASH` 填进 `.env` 后重启服务，再在每台电脑上重新连接 |
| 清空云端 | 停掉服务，删除并重建 `xcos_sync` 数据库 |

## 连不上时

| 设置页显示 | 看哪里 |
|---|---|
| 连不上同步服务 | 容器与隧道是否在运行 |
| 连得上服务，但连不上它的数据库 | `.env` 里的 `PG…`；容器日志会写明原因 |
| 连接码不对 | `.env` 里的 `SYNC_TOKEN_HASH` 是否与这个连接码是同一次生成的 |
| 返回的不是同步服务 | 隧道的子域名指向；Cloudflare 的 Access、WAF 或 Bot Fight Mode 是否拦截 |

## 接口

除 `/health` 外都要带 `Authorization: Bearer <令牌>`。令牌由连接码算出，算法见 `src/core/xcos-sync.js` 的 `derive`。

| 接口 | 作用 |
|---|---|
| `GET /health` | 服务与数据库是否正常 |
| `GET /v1/changes?since=<版本号>&skip=<设备>` | 某个版本之后变过的项，分页 |
| `POST /v1/push` | 送出改动。每一项带上次看到的版本号；别的电脑先改过时不覆盖，返回服务器上的那一份 |
| `GET /v1/history` | 被改掉或删掉的旧版本 |
| `POST /v1/restore` | 把旧版本写回成当前版本 |

## 开发

```sh
npm install && npm --prefix test install   # 测试用的临时 PostgreSQL 单独安装，约 330 MB
npm test
```
