# Projennial 用户反馈 CloudBase 后端（可选 · v2.1）

> 用户反馈的「公网集中收集」部件：CloudBase **HTTP 云函数** + 云数据库 `feedback` 集合。
> 不部署也不影响已有功能：未配置 `feedback.endpoint` 时，反馈照旧只写本机 `data/feedback.csv`。

## 当前部署：CloudRun 云托管（GitHub main 自动部署）

- 仓库根 **`Dockerfile`** 只打包 `cloudbase/feedback-http`：`node:24-slim` → `npm ci --omit=dev` → `node index.js`；`ENV FEEDBACK_PORT=80`，与云托管服务配置的端口 **80** 一致；`ENV TCB_ENV=vibesounds-d7gchju7g350a512b`。
- **鉴权（实测修正）**：CloudRun 容器**不会**自动带 CloudBase 凭证（002 部署日志 `MISSING_CREDENTIALS`）。请在「环境管理 → API Key 配置 → 服务端 API Key」创建一个服务端 API Key，并把它加为云托管服务的环境变量 `CLOUDBASE_APIKEY`；代码的 `getDb()` 会自动读取它传给 SDK。（HTTP 云函数的 API Key 设置同理。）
- `.dockerignore` 排除了 `dist/`（1.5GB）、`node_modules/` 等，只把 Dockerfile 与 `cloudbase/feedback-http/` 送进构建。
- 云托管服务：`projennial-backend`；环境：`vibesounds-d7gchju7g350a512b`；默认域名 `https://projennial-backend-247789-8-1329978361.sh.run.tcloudbase.com`；端口 80；容器规格 0.5 核 1G。
- **建集合**：云开发控制台 → 文档型数据库 → 新建集合 `feedback`（权限「所有用户不可读写」）；建议建 `created_at_ms` 降序索引。还没有集合时提交会 500。
- **自动部署**：GitHub main push → 云托管克隆 main → 读根 Dockerfile → 构建并部署。2026-12-21 18:44:52 的首次部署（001）因 `open Dockerfile: no such file or directory` 构建失败；补 Dockerfile 后 push `9cefd9b`，19:01 仍 404，**002 于 19:47:20 部署完成**（是否 push 自动触发未能记录）。
- **自动部署（23:39 启用）**：控制台「更新Git平台部署」选 `Haobot/Projennial` + `main` + 勾选「启用自动部署」→ 版本 **005**（23:41 正常，管理 API 200）。GitHub push webhook 已 active（id `728023519` → `http://webhook.tcloudbase.com/`）。之前 002 后 push 没有新版本，是因为自动部署未启用。
- **当前状态（2026-12-21 23:17）**：已在控制台「API Key 设置」中选用服务端 API Key（`CLOUDBASE_APIKEY`）；部署版本 **003** 成功；`POST /feedback` 200 且写入 `feedback` 集合。仓库 `config.default.json` 的 `feedback.endpoint` 已设为 `https://projennial-backend-247789-8-1329978361.sh.run.tcloudbase.com/feedback`；`PM_FEEDBACK_ENDPOINT`（优先级最高）或 `config.local.json` 的 feedback 仍可覆盖。
- 该 API Key 为 180 天（2027-06-19 失效）；到期前在「环境管理 → API Key 配置」重新创建，然后到云托管服务配置的「API Key 设置」改选即可。未写入仓库。

## 开发者反馈管理台（公开网页 `/admin`）

- **地址**：`https://projennial-backend-247789-8-1329978361.sh.run.tcloudbase.com/admin`。由 CloudRun 服务同源托管，不依赖本地服务。普通用户的反馈页/侧栏没有任何入口；旧版本地 `/admin/feedback`、本地管理代理、本地页面文件与反馈页链接已全部移除。
- 页面默认只有「开发者入口」登录框，不含任何反馈数据；未登录时不会请求管理接口。输入 `FEEDBACK_ADMIN_TOKEN` 后口令只存当前标签页的 `sessionStorage`，可退出登录。静态壳带 `X-Robots-Tag: noindex, nofollow`、CSP（禁止 iframe）与 `X-Frame-Options: DENY`。
- 管理能力：状态统计、全文搜索、来源/优先级/状态/排序筛选、详情抽屉编辑状态/优先级/标签/内部备注、批量状态/删除、CSV 导出。
- 同源管理接口：`GET /feedback/admin/list`、`POST /feedback/admin/update`、`POST /feedback/admin/delete`（`ids` 最多 100）。都要求 `Authorization: Bearer <FEEDBACK_ADMIN_TOKEN>`；未配置口令 404，口令错误 401。
- 静态资源：`GET /admin` → `admin.html`，`/admin/admin.css`、`/admin/admin-theme.css`、`/admin/admin.js`、`/admin/admin-icon.svg`。Dockerfile 已把这 5 个文件打进镜像。
- 后台字段（老记录默认值）：`status`（`new` / `doing` / `done` / `ignored`）、`priority`（`p0` / `p1` / `p2` / `p3` / 空）、`admin_note`（≤4000 字）、`tags`（≤12 个字符串）、`updated_at` / `updated_at_ms`。`content` / `source` / `created_at` 不可改。
- 开发者的口令值只保存在本地 gitignored 的 `config.local.json` → `feedback.adminToken`（作为笔记，不参与本地代理）。登录 `/admin` 时从那里复制粘贴。


**冷启动超时（2026-12-22 修复）**：CloudRun 闲置后会缩到 0。日志实证：隔夜首次 `POST /api/feedback` 在 `10004ms` 被旧默认 10s 超时中止（`The operation was aborted due to timeout`），随后人工 `/health` 与提交都 <1s；是冷启动首请求等待。现在默认 `feedback.timeoutMs=30000`，超时或云端 5xx 时自动重试 1 次（首请求通常已把实例唤醒），两次都超时返回中文 502「云端反馈服务响应超时（可能正在唤醒服务），请稍后重试」，不再暴露英文 AbortError。

> 下面是路线 A（CloudBase HTTP 云函数，端口 9000，原批准时的方案）的部署手册；CloudRun 路线复用同一份 `cloudbase/feedback-http/index.js`。

## 架构

```
插件 / 网页控制台（反馈视图）
  │  POST /api/feedback  { content, source }
  ▼
Projennial 本地服务
  │  配置了 feedback.endpoint 时：POST <CloudBase HTTP 云函数 URL>
  ▼
CloudBase HTTP 云函数  →  云数据库 feedback 集合（content / source / created_at）
  ▲
  └── 管理员：CloudBase 控制台 → 数据库 → feedback
      或 GET <URL 所在域名>/feedback/list（Authorization: Bearer <FEEDBACK_ADMIN_TOKEN>）
```

配置 `feedback.endpoint` 后，本地 `POST /api/feedback` **先写云端**，云端成功才再写本机 `feedback.csv`；
云端失败会返回 502「云端反馈收集失败：…」，前端行内 + toast 显示错误并保留输入，可重试。

## 目录

```
cloudbase/
├── README.md                本文件
└── feedback-http/           CloudBase HTTP 云函数（Node.js 24，监听 9000）
    ├── index.js             路由：POST /feedback · GET /feedback/list · GET /health
    ├── package.json         依赖：@cloudbase/js-sdk · @cloudbase/signature-nodejs
    ├── scf_bootstrap        启动脚本：exec node index.js
    └── .gitignore           node_modules/ · *.zip
```

## 部署（CloudBase 控制台，无需 CLI）

### 1. 准备环境

- 登录 [云开发 CloudBase 控制台](https://tcb.cloud.tencent.com/)，进入/新建一个环境。
- 记下**环境 ID**（例如 `projennial-1a2b3c`）。
- 运行环境选 **Node.js 24**（云函数 V2 的 HTTP 云函数只支持 Node.js 24）。

### 2. 打包并上传 HTTP 云函数

```bash
cd cloudbase/feedback-http
zip -r ../projennial-feedback.zip index.js package.json scf_bootstrap
```

在控制台：**云函数 → 新建云函数 → HTTP 云函数**：

| 配置项 | 值 |
|---|---|
| 函数名称 | `projennial-feedback` |
| 运行环境 | Node.js 24 |
| 部署方式 | 本地上传 `projennial-feedback.zip` |

上传的 zip 根目录必须直接是 `index.js` / `package.json` / `scf_bootstrap`（不要把 `feedback-http/` 目录本身套进去）。
平台会按 `package.json` 安装依赖（`@cloudbase/js-sdk`、`@cloudbase/signature-nodejs`）。

进入函数**函数配置**，做三件事：

1. **执行超时**调到 ≥ 10 秒（默认 3 秒，冷启动 + 数据库首次调用可能不够）。
2. **API Key 设置 → 开启**：HTTP 云函数不会自动拿到腾讯云临时密钥，开启后平台会把服务端 API Key 注入为环境变量 `CLOUDBASE_APIKEY`，`@cloudbase/js-sdk` 自动读取。
3. （可选）环境变量 `FEEDBACK_ADMIN_TOKEN` = 一串随机长口令（如 `openssl rand -hex 24`）。设置后才启用 `GET /feedback/list` 管理列表；不设置时该路由直接 404，管理员改在控制台数据库查看。

可选环境变量：`FEEDBACK_COLLECTION`（默认 `feedback`）。`TCB_ENV` 通常由平台自动注入。

### 3. 建云数据库集合

- **数据库 → 新建集合**，名称 `feedback`。
- **权限**设为「所有用户不可读写 / 仅管理端可读写」——函数使用服务端 API Key 读写，客户端不直接连数据库。
- **索引**：给 `created_at_ms` 建一个降序索引（管理列表按它倒序；数据量大时 `orderBy` 需要）。

字段（函数写入）：

| 字段 | 说明 |
|---|---|
| `content` | 反馈正文（trim 后 1–2000 字） |
| `source` | `dsh`（DSH 插件内嵌抽屉）/ `web`（网页控制台） |
| `created_at` | `YYYY-MM-DD HH:mm:ss`（北京时间） |
| `created_at_ms` | 毫秒时间戳，用于倒序 |
| `schema` | 固定 `1` |

### 4. 配 HTTP 网关路由

**HTTP 网关 → 路由管理 → 新建**：

| 配置项 | 值 |
|---|---|
| 域名 | 默认域名（也可用已备案的自定义域名） |
| 触发路径 | `/feedback` |
| 关联资源类型 | 云函数 |
| 具体云函数实例 | `projennial-feedback` |
| 版本 | `$LATEST`（或 `$DEFAULT`） |

保存后得到访问地址，形如 `https://<envId>.<region>.app.tcloudbase.com/feedback`（以控制台实际显示的为准）。
函数内部同时接受 `/feedback`、`/api/feedback`；如果触发路径设成 `/api/feedback` 也能用。

### 5. 自检

```bash
# 提交一条测试反馈
curl -X POST 'https://<envId>.<region>.app.tcloudbase.com/feedback' \
  -H 'Content-Type: application/json' \
  -d '{"content":"部署自检：这是一条云收集测试","source":"web"}'
# → {"ok":true,"data":{"id":"…","content":"…","source":"web","created_at":"2026-12-21 …"}}

# 管理列表（仅当设置了 FEEDBACK_ADMIN_TOKEN）
curl 'https://<envId>.<region>.app.tcloudbase.com/feedback/list?limit=10' \
  -H 'Authorization: Bearer <FEEDBACK_ADMIN_TOKEN>'
```

也可以直接在 CloudBase 控制台 → 数据库 → `feedback` 里看到带 `created_at` / `content` 的记录。

### 6. 接入 Projennial

把云函数 URL 填到仓库根目录的 `config.default.json` 里的 `feedback.endpoint`（插件/桌面版的新用户默认生效）；
或写到 `config.local.json` 的 `feedback.endpoint` 覆盖；或临时设环境变量 `PM_FEEDBACK_ENDPOINT`：

```json
"feedback": {
  "endpoint": "https://<envId>.<region>.app.tcloudbase.com/feedback",
  "timeoutMs": 10000
}
```

然后执行 `node tools/sync-dsh-plugin.js` 同步插件副本（DSH 插件读 `dsh-projennial/pm/config.default.json`），重启服务/DSH 生效。
之后在「反馈」视图提交：成功会同时进入 CloudBase 与本地 `feedback.csv`；云函数不可用时会看到明确错误（502）并保留输入。

## 接口

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/feedback`（或 `/api/feedback`、`/`） | body `{content, source?}`；成功 200 `{ok:true,data:{id,content,source,created_at}}`；空内容 / 超 2000 字 400；限流 429；DB 异常 500 |
| GET | `/feedback/list?limit=100` | 需 `Authorization: Bearer <FEEDBACK_ADMIN_TOKEN>`；返回 `{ok:true,data:{items,total}}`，按 `created_at_ms` 倒序，`limit` 1–200 |
| GET | `/health` | `{ok:true,data:{service:'projennial-feedback',time:'…'}}` |
| OPTIONS | 任意路径 | CORS 预检 204 |

CORS 对所有响应开放 `*`（写接口是公开匿名接口，不携带 Cookie/凭据）；管理列表靠 Bearer 口令，口令只放函数环境变量里，不进仓库或前端。

## 限流与安全

- 函数内对写接口做了**单实例内存限流**：同一 IP 每分钟 20 条（`x-forwarded-for` / socket 地址），超过 429。云函数会多实例横向扩展，这个限流不是全局限流；生产建议在 **HTTP 网关 / 云开发流量控制**里再加一层按 IP 限频。
- 入参：JSON 对象、请求体 ≤ 32KB、`content` trim 后 1–2000 字；`source` 只接受 `dsh` / `web`（其它归一为 `web`）。
- 集合权限不要开「所有用户可读写」；管理员尽量用 CloudBase 控制台数据库；`FEEDBACK_ADMIN_TOKEN` 是可选的管理列表口令，别提交到 git。
- 不在客户端保存任何密钥。云函数的 `CLOUDBASE_APIKEY` 由 CloudBase 控制台「API Key 设置」注入。

## 本地单测

```bash
node tests/cloudbase-feedback-function.js   # 注入假云数据库，不需要真实 CloudBase 环境
```

覆盖：提交 / 校验 / 400 / 405 / 404 / CORS / 管理列表口令 / 倒序 / limit / 429 限流 / DB 异常 500。
