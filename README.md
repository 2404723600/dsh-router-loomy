# dsh-router-loomy

[![npm version](https://img.shields.io/npm/v/dsh-router-loomy.svg)](https://www.npmjs.com/package/dsh-router-loomy)
[![npm downloads](https://img.shields.io/npm/dm/dsh-router-loomy.svg)](https://www.npmjs.com/package/dsh-router-loomy)
[![license](https://img.shields.io/npm/l/dsh-router-loomy.svg)](./LICENSE)

把 **Loomy（讯飞 Loomy 办公助手云端通道）** 作为供应商接入 [dsh-router](https://www.npmjs.com/package/dsh-router-core) 的插件。

- 上游对 OpenAI **Chat Completions 完全兼容**：单端点 `POST {baseUrl}/chat/completions`，SSE 流式；
- 鉴权为 `Authorization: Bearer <session>`，session 自动取自本机 Loomy 客户端登录后落盘的
  `userData/auth-session.json`，无需手动粘贴（**客户端只在登录时需要，平时不用开**）；
- 插件只实现差异化逻辑（`status` / `listModels` / `chatOnce` / `dispose` / `generateLoginUrl` /
  `pollLogin` / `completeLogin` / `removeLink`），选号、冷却、换号、别名、模型启用状态、积分缓存
  等通用能力由 dsh-router 核心统一管理。

## 安装

```powershell
npm install dsh-router-loomy
```

`@deepseek-ai/cordis` 与 `cordis` 是 peerDependencies，由 dsh 宿主注入，无需手动安装。
装好后按 [配置到 dsh profile](#配置到-dsh-profile) 注册进 bundle。

## 快速开始（本地开发）

```powershell
npm install        # 安装依赖（peerDependencies 由 dsh 宿主注入）
npm run build      # 干净构建：先删 lib/ 再 tsdown 打包
npm run typecheck  # tsc --noEmit
npm test           # 单元测试（Node 22 直接跑 .ts）
npm run smoke      # 端到端冒烟：真实调用上游，需要有效会话
```

## 配置到 dsh profile

以 `web` profile（`C:\Users\Administrator\.dsh\profiles\web`）为例：

1. 在 profile 目录安装本插件，二选一：
   - 从 npm 安装（推荐）：`npm install dsh-router-loomy`
   - 本地开发：`npm install "<本工程绝对路径>"`，或软链
     `cmd /c mklink /J "node_modules\dsh-router-loomy" "<本工程绝对路径>"`
2. 在 profile 的 `package.json` 里注册包与 bundle：

   ```json
   {
     "dependencies": { "dsh-router-loomy": "^0.2.0" },
     "dsh": { "profile": { "bundles": ["dsh-router-loomy"] } }
   }
   ```

   `dsh-router-traework` 与 `dsh-router-core` 必须也在 bundles 中；本插件与它们的先后顺序无关
   （核心用 `ctx.inject` 延迟注入，等 `router.suppliers` 就绪后再追加）。
3. 重启 dsh。启动日志出现 `[dsh-router-loomy] registered router.suppliers: loomy` 即装配成功。

## 使用

面板上的操作路径：

1. 在 dsh-router 面板的 Loomy 卡片点 **「添加链接」** → 插件启动本机 Loomy 客户端，并给出
   指向客户端状态页的链接；
2. 在弹出的客户端窗口里登录；
3. 回到面板点 **「完成添加」** → 插件读取 `auth-session.json` 登记账号，完成。

客户端已登录过的话**不需要任何操作**：插件每次读状态时都会自动扫描登录态文件，面板上直接
出现账号 `本机客户端 · 132****3519`，状态列带出「客户端运行中 / 未运行」。

### 客户端状态页

```
http://127.0.0.1:<面板端口>/router/api/loomy/client
```

显示客户端路径、运行状态、登录态是否已加载、脱敏会话串与登录时间，并提供「打开客户端」按钮；
自动识别不可用时也可以在此手动填入会话串兜底。变更类操作带进程级 CSRF 令牌。

### 客户端定位

安装位置由安装器决定，注册表里没有 App Paths 也没有卸载项，所以按优先级探测：
`LOOMY_CLIENT_EXE` 环境变量 → `%LOCALAPPDATA%` → `%APPDATA%` → 公共目录 → 各盘符的
`\loomy`、`\Program Files\Loomy`。

探测不到时用环境变量指定完整路径，然后重启 dsh：

```powershell
$env:LOOMY_CLIENT_EXE = "D:\loomy\Loomy.exe"
```

## 注意事项

**客户端不用常开。** 只在登录那一次需要。请求路径只读 `auth-session.json` 的 `session` 字段
发 Bearer 头，不碰客户端进程；插件对客户端的调用只用于状态显示、打开按钮与路径探测。
实测客户端进程数为 0 时上游请求正常。

**手动填会话串只填 `session` 值。** 状态页的输入框不接受整段 JSON，粘贴整个文件内容会被判为
无效串。文件位于 `C:\Users\Public\Loomy\<安装ID>\userData\auth-session.json`，字段为
`session` / `userid` / `phone` / `updatedAt`，取 `session` 的值（不含引号）填入即可，会登记成
独立的 `key-N` 账号。整个文件只有 137 字节，从另一台已登录机器拷到同一路径也行。

**会话不按固定时长过期。** 上游未给出过期时间；实测落盘 48 天后仍有效。失效判据是上游返回
401/403，此时插件上报 `session_dead`，核心冷却账号 30 分钟 —— 重开客户端重新登录即可，
登录态文件按 mtime + 5 秒 TTL 热重载，**无需重启 dsh**。

**单账号并发上限约 5。** 超出立刻返回 429「模型服务当前繁忙」，属上游限制。插件对此就地重试
（见 [上游异常行为](#上游异常行为)）；若组合的两条腿指向同一账号，拥塞时没有回退空间，
加账号或换供应商才是根本解。

## 上游契约

| 项 | 取值 |
| --- | --- |
| 端点 | `POST https://loomyad.xunfei.cn/api/v1/chat/completions` |
| 鉴权 | `Authorization: Bearer <session>` |
| 必带头 | `traceparent`（缺失会挂死）、`chatid`、`msgid`、`loomy-version`、`invokeorigin` |
| 可选头 | `x-session-affinity`（会话亲和）；子调用可带 `x-parent-session-id` |
| 响应 | `200` + `text/event-stream`，`data: chat.completion.chunk` 帧 + `data: [DONE]` |
| 末帧 usage | `{prompt_tokens, completion_tokens, total_tokens, …, points_consumed}`（`points_consumed` 为平台积分字段） |

响应帧内 `model` 可能与请求不一致（网关改写），解析以帧内为准。完整实测记录（帧形态、请求体、
最小复现命令）见 [docs/loomy-upstream.md](docs/loomy-upstream.md)。

### 上游异常行为

上游有三类不符合 OpenAI 规范的行为，插件均已做兜底：

| 现象 | 判定 | 插件处置 |
| --- | --- | --- |
| 生成未结束就发 `data: [DONE]`，不给 `finish_reason` | 静默截断 | 扣住 `[DONE]`，让核心按 `TRANSPORT` 报错并自动重试；连续 2 次后改补 `length` 放行，避免反复重发长上下文 |
| 非流式响应正文为空、只有 `reasoning_content`，但 `finish_reason:"length"` | 合法长度截断 | 放行，由核心按 max-tokens 收尾 |
| 并发超限返回 429「模型服务当前繁忙」，无 `Retry-After` | 短窗口拥塞 | 就地退避 2s / 4s 重试；用尽后回传 `resetAt = now + 5s`，避免核心指数退避到 5 分钟 |

判定条件与实测数据的细节见 [docs/loomy-upstream.md](docs/loomy-upstream.md#7-异常行为实测)。

## 目录结构

```
src/
  index.ts        插件 host half：追加 router.suppliers 工厂 + 注册客户端状态页路由
  supplier.ts     独立入口（default 导出 factory，供目录投放用）
  provider.ts     LoomySupplier：会话/账号、模型目录、chatOnce 编排
  accounts.ts     账号管理与 session 解析
  client-app.ts   客户端定位 / 启动 / 运行探测
  client-page.ts  客户端状态页（自带 CSRF 令牌）
  models.ts       模型目录拉取与内置回退清单
  contract.ts     结构镜像契约（不 import 宿主类型，离线可构建）
  api/            请求构造、追踪头、SSE 切分与守卫、错误归一化、常量
lib/              构建产物
scripts/smoke.mjs 端到端冒烟脚本
docs/             上游契约实测记录
cordis.patch.yml  声明本包是 DSH bundle
```

## 发布

`prepack` 会自动构建，直接发布即可。本机默认 registry 若为镜像站需显式指定官方源；账号开启
2FA 时需使用带 **bypass 2FA** 且具备 **Read and write** 权限的 Granular Token。

```powershell
npm publish --registry https://registry.npmjs.org/
```

## 许可

MIT
