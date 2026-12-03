# Loomy 上游通道契约（实测记录）

本文件记录 `dsh-router-loomy` 实现所依据的上游契约。取证方式：**只读**——用 Loomy 客户端
内置的 LLM 调试反向代理（启动前设 `LOOMY_LLM_DEBUG_PROXY=1`、
`LOOMY_LLM_DEBUG_PROXY_LOG=<路径>`、`LOOMY_LLM_DEBUG_PROXY_LOG_SECRETS=1`）导出真实
请求/响应，无需注入证书、不改动客户端源码。**注意：本文件不记录任何真实凭据。**

## 1. 端点与鉴权

| 项 | 取值 |
| --- | --- |
| method | `POST` |
| URL | `https://loomyad.xunfei.cn/api/v1/chat/completions` |
| 鉴权 | `authorization: Bearer <session>`（session 来自 `userData/auth-session.json`） |
| content-type | `application/json` |
| user-agent | `opencode/1.14.22 ai-sdk/provider-utils/4.0.23 runtime/bun/1.3.13` |

实测 3 组请求全部命中同一端点，未出现 `/models`、`/messages`、`/images/generations` 等其它端点；
LLM 端点只用 `Authorization`，不含 `token:` 头（平台其它接口才用 `token` 头）。

## 2. 必带追踪头

| 头 | 形态 | 说明 |
| --- | --- | --- |
| `traceparent` | `00-<32hex>-<16hex>-01` | **缺失会导致上游连接挂死**，必须自带 |
| `chatid` | `chat-<uuid>` | 会话标识，同一会话的多条请求相同 |
| `msgid` | `msg-<uuid>` | 消息标识；同一条助手消息的请求/收尾复用同一值 |
| `loomy-version` | `0.9.36` | 客户端版本号 |
| `invokeorigin` | `user` / `system` | 用户主动调用填 `user`，后台子调用（记忆提取/标题生成）填 `system` |
| `x-session-affinity` | `ses_<21 位 base62>` | 可选，会话亲和，每次调用可不同 |
| `x-parent-session-id` | `ses_<...>` | 仅子调用出现，指向父会话 |

插件侧实现见 `src/api/headers.ts`（`buildTracingHeaders`），单测覆盖形态与可复用性。

## 3. 请求体

顶层键：`model`、`max_tokens`、`messages`、`tools`、`tool_choice`、`stream`、`stream_options`。

```json
{
  "model": "deepseek-v4-flash-0731",
  "max_tokens": 32000,
  "messages": [
    { "role": "system", "content": "……" },
    { "role": "user", "content": [{ "type": "text", "text": "……" }] }
  ],
  "tools": [{ "type": "function", "function": { "name": "bash", "description": "……", "parameters": {} } }],
  "tool_choice": "auto",
  "stream": true,
  "stream_options": { "include_usage": true }
}
```

- `messages[].content` 允许**字符串**或 **parts 数组**（`[{type:"text", text}]`）两种形态；
- `tools` 为 OpenAI 标准 `function` 数组；`tool_choice` 实测为 `auto`；
- 流式需 `stream: true`，并要求 `stream_options.include_usage: true` 才会在末帧返回 `usage`。

## 4. 响应

状态码 `200`，响应头 `content-type: text/event-stream`（`server: xunfei`，`transfer-encoding: chunked`）。

帧形态为**纯 SSE**：无 `event:` / `id:` 行、无心跳注释，帧以空行分隔。

```
data: {"id":"<uuid>","object":"chat.completion.chunk","created":<ts>,"model":"<model>","choices":[{"index":0,"delta":{...},"finish_reason":null}]}

...（N 帧）

data: {...,"choices":[{"index":0,"delta":{"role":"assistant"},"finish_reason":"stop"}],"usage":{...}}

data: [DONE]
```

- `delta` 键形态：`{role, reasoning_content}`（思维链）、`{role, content}`（正文）、`{role}`（收尾帧）；
- 末帧 `usage` 结构：
  `{prompt_tokens, completion_tokens, total_tokens, prompt_tokens_details:{cached_tokens}, completion_tokens_details:{reasoning_tokens}, points_consumed}`；
  **`points_consumed` 是 Loomy 平台积分字段，非 OpenAI 标准**；
- `tools` 被真实触发时预期出现 `tool_calls` 帧（`finish_reason: "tool_calls"`），插件已按 index 合并分片；
- **响应帧内 `model` 可能与请求体不一致**（实测请求 `deepseek-v4-flash-0731`、某些子调用响应回 `qwen3.5-flash`，
  疑似网关按小模型路由/改写）。插件解析以帧内 `model` 为准，不做一致性校验。

## 5. 最小可复现请求

```powershell
$s = "<auth-session.json 的 session>"
curl.exe -N -X POST "https://loomyad.xunfei.cn/api/v1/chat/completions" `
  -H "Content-Type: application/json" -H "Authorization: Bearer $s" `
  -H "loomy-version: 0.9.36" `
  -H "chatid: chat-00000000-0000-0000-0000-000000000000" `
  -H "msgid: msg-00000000-0000-0000-0000-000000000000" `
  -H "invokeorigin: user" `
  -H "traceparent: 00-00000000000000000000000000000001-0000000000000001-01" `
  -d '{\"model\":\"deepseek-v4-flash-0731\",\"max_tokens\":32000,\"messages\":[{\"role\":\"user\",\"content\":\"测试\"}],\"stream\":true,\"stream_options\":{\"include_usage\":true}}'
```

非流式：`"stream": false` 并去掉 `stream_options`，响应退化为单个标准 `chat.completion` 对象。
（上游是否强依赖 `stream: true` 尚未逐一实测；插件对「请求非流式但网关仍回 SSE」的情况已做聚合兜底，
见 `src/api/sse.ts` 的 `aggregateSseToCompletion`。）

## 6. 未实测项（遗留）

- `@ai-sdk/anthropic` 路线（预期走 `/messages`）—— 本插件未使用；
- `tools` 真实触发时的 `tool_calls` 帧（仅有单测夹具覆盖）；
- 上游是否强依赖流式。

## 7. 异常行为实测

上游有三类不符合 OpenAI 规范的行为，插件针对每一类都做了兜底。本节记录判据与实测数据。

### 7.1 静默截断（流式）

**现象**：模型回复「话没讲完」，但无任何报错，回合正常结束。

**机制**：上游**在生成未结束时就发 `data: [DONE]`，只是不给 `finish_reason`**。
dsh-router 核心在 `[DONE]` 处若无 `finish_reason` 就默认按 `{kind:'stop'}` 收尾，
只有「一个内容块都没有」才报 `EMPTY_RESPONSE` —— 而 reasoning 块也会进入内容序列，
所以「只有推理、没有正文」同样算正常完成。

**判据**：正常完成一定有 `finish_reason`（`stop` / `tool_calls`）；**没有就是被截断**。
区分「撞上限」看 `usage.completion_tokens >= 本次下发的 max_tokens`。

**插件处置**（`src/api/sse.ts` 的 `guardUpstreamStream`）：

| 收尾形态 | 判定 | 处置 |
| --- | --- | --- |
| 有 `finish_reason`、有正文或工具调用 | `ok` | 原样放行（字节级零改动） |
| 无 `finish_reason`，且 `completion_tokens < max_tokens` | `truncated` | 扣住 `[DONE]`，核心按 `TRANSPORT` 报错并自动重试 |
| 无 `finish_reason`，但 `completion_tokens >= max_tokens` | `capped` | 补一帧 `finish_reason:"length"` 放行 |
| 有 `finish_reason`，但只有推理、无正文无工具调用 | `truncated` | 同上 |

重试会重发整段上下文（实测动辄 10 万 prompt token，按积分计费），所以同一
(账号, 模型) **连续截断 2 次后不再逼重试**（`MAX_TRUNCATION_RETRIES = 2`），改为补 `length`
放行，避免无限烧积分。任一正常收尾清零计数。

实现前提：输出侧需保留 ≤32 字节再吐，否则 `data: [DONE]` 跨 chunk 时扣不住。

### 7.2 合法的长度截断被误判为空响应（非流式）

**现象**：账号卡片显示「冷却中 / `upstream returned empty response` / 剩余 1 分钟」。

**机制**：撞 `max_tokens` 时上游返回 `content:""` + `reasoning_content` 约 110–120 字 +
`finish_reason:"length"` + `completion_tokens == max_tokens`（连打 10 次 6 次复现）。
这是**合法的长度截断**，核心的 `mapFinishReason` 会映射成 `{kind:'max-tokens'}` 正常收尾。

**关键约束**：核心 `RULES` 中 `unknown: {cooldown:"transient"}`，而 `isTransient()` 只含
`transport | unavailable` —— 即 **`unknown` 只冷却、不重试**。所以「静默截断」在非流式
必须用 `transport` 表达，用 `unknown` 只会把账号关掉。

**插件处置**（`classifyCompletion(body, maxTokens)`）：

| 分类 | 条件 | 处置 |
| --- | --- | --- |
| `ok` | 有正文或工具调用 | 放行 |
| `capped` | 正文为空，但 `finish_reason:"length"` 或 `completion_tokens >= max_tokens` | 放行，按 max-tokens 收尾 |
| `truncated` | 正文为空、只有推理、无合法收尾 | 报 `transport` → 自动重试 |
| `empty` | 连 `choices` / `message` 都没有 | 报 `unknown`，保持空响应语义 |

非流式 JSON 与「请求非流式但网关回 SSE」的聚合分支统一走 `provider.rejectEmptyCompletion()`。

### 7.3 429「繁忙」被放大成数分钟全灭

**现象**：`503 {"code":"no_healthy_supplier","message":"combo \"loomy\": all models unavailable"}`。

**机制**：

1. 上游**单账号并发上限约 5**，第 6 个并发立刻回
   `429 {"message":"模型服务当前繁忙，请稍候","type":"rate_limit_error"}`，
   **无 `Retry-After`、无重置时刻**。等 60s 后串行请求全部 200 ⇒ 短窗口拥塞，不是额度。
2. 插件 `stateFromStatus(429) = 'rate_limit'` → 核心走**指数退避**
   （`BACKOFF_BASE_MS = 2e3` 起翻倍，封顶 5 分钟）。
3. 本插件单账号，`pool.pick` 没有别的号 → 冷却期零尝试直接失败。
4. combo 两条腿打同一个账号 ⇒ 一起失败 ⇒ combo 全灭。

**判据**：`usage.json` 中失败请求 `durationMs` 仅 4–21ms 且 `supplier`/`model` 为空
⇒ 根本没到上游，是选号阶段被冷却挡掉。

**插件处置**：`sendRequestWithBusyRetry` 对繁忙 429 就地退避 **2s / 4s** 重试（最多 2 次）；
重试用尽后回传 `resetAt = now + 5s`（核心对 `rate_limit` 优先采用 resetAt）。
带重置时刻的频率配额（如 6004）不重试，照旧上报。
