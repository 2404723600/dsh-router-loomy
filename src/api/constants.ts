/**
 * Loomy 供应商常量。
 *
 * 上游事实来源（全部为实测/取证结果，非猜测）：
 *   - 端点与鉴权：D:\loomy\ 静态分析 + LLM 调试代理实测（docs/loomy-upstream.md）
 *   - 模型清单：本机 C:\Users\Public\Loomy\<安装ID>\opencode\opencode.json 的
 *     provider.imodel.models（12 个），并在 /models 实测中复核
 */
import type { LoomyModelInfo } from '../types.ts'

/** 供应商 id / 名称（dsh-router 内部标识，模型全名 = <alias>/<modelId>）。 */
export const SUPPLIER_ID = 'loomy'
export const SUPPLIER_NAME = 'Loomy'

/**
 * 路由优先级：数值越小越优先。
 * 参照值：opencode（完全免费直连）= 0，nvidia（第三方 key）= 20。
 * Loomy 走本机客户端登录态、对话会消耗账号积分（上游按 points_consumed 计费），
 * 故排在完全免费通道之后；比 nvidia 靠前，因其是本机已装客户端的自有通道。
 */
export const PRIORITY = 10

/** 上游 OpenAI 兼容端点（opencode.json provider.imodel.options.baseURL）。 */
export const DEFAULT_BASE_URL = 'https://loomyad.xunfei.cn/api/v1'

/** 追踪头 loomy-version 的取值（对应 Loomy 客户端版本）。 */
export const DEFAULT_LOOMY_VERSION = '0.9.36'

/** 对话请求超时：与客户端 opencode.json options.timeout 一致（20 分钟）。 */
export const DEFAULT_TIMEOUT_MS = 1_200_000

/** /models 拉取超时（轻量调用，短超时避免拖慢面板）。 */
export const DEFAULT_MODELS_TIMEOUT_MS = 20_000

/** 上游模型目录内存缓存 TTL。 */
export const DEFAULT_MODELS_TTL_MS = 600_000

/**
 * 登录态文件重新读取间隔。
 * 客户端重新登录会重写 auth-session.json；5s 的窗口既能及时跟上换号，
 * 又不至于让面板轮询把磁盘读热。
 */
export const DEFAULT_SESSION_TTL_MS = 5_000

/**
 * 上游流式收尾异常时，最多连续触发多少次「扣住 [DONE] 逼核心重试」。
 *
 * 上游（讯飞网关）会在生成没结束时就发 `[DONE]` 且不给 `finish_reason`，
 * 插件扣住 `[DONE]` 让核心按 TRANSPORT 重试即可拿到完整回答。但重试会重发
 * 整段上下文（实测动辄 10 万 prompt token，按积分计费），所以连续截断到
 * 这个次数后就不再逼重试，改为补 `length` 收尾标记放行 —— 至少界面能看出
 * 「被长度截断」，而不是无限烧积分。任一正常收尾都会清零计数。
 */
export const MAX_TRUNCATION_RETRIES = 2

/**
 * 上游 429「模型服务当前繁忙，请稍候」的重试退避（毫秒，逐次）。
 *
 * 2026-12-03 实测：单账号并发上限约 5，第 6 个并发请求立刻回
 * `HTTP 429 {"message":"模型服务当前繁忙，请稍候","type":"rate_limit_error"}`，
 * 且**没有任何 Retry-After / 重置时刻**。这种 429 是「此刻并发挤满」的拥塞，
 * 不是账号级频率配额 —— 在跑的请求 4~9s 就结束，等几秒重发通常就过了。
 *
 * 插件在这一层就地重试（而不是把 429 直接抛给核心）有两个原因：
 *   1. 核心拿到 429 会按 `rate_limit` 做指数退避（2s→4s→…→5min），单账号
 *      供应商没有别的号可换，退避出来的几分钟全是 503；
 *   2. 本轮请求本来还能救回来，交给核心就只能失败。
 *
 * 数组长度 = 重试次数；总等待 6s，覆盖实测的拥塞窗口。
 */
export const BUSY_RETRY_DELAYS_MS = [2_000, 4_000]

/**
 * 429 繁忙时回给核心的「重置时刻」偏移（毫秒）。
 *
 * 核心 `noteFailure` 对 `rate_limit` 会优先采用插件给的 `resetAt`，其次才是
 * 指数退避。上游既然没给重置时刻，这里就给一个「短暂可恢复」的保守值：
 * 真撞上时只冷 5s，而不是退避到 5 分钟把账号整段时间关死。
 */
export const BUSY_RESET_HINT_MS = 5_000

/** 本机登录态账号的固定 uid（非面板添加，不可删除）。 */
export const AUTO_UID = 'local-session'

/** 面板手填 Key 的 uid 前缀（uid 形如 key-1、key-2）。 */
export const KEY_UID_PREFIX = 'key-'

/** Loomy 客户端公共数据根目录（含 <安装ID>/userData、<安装ID>/opencode）。 */
export const DEFAULT_PUBLIC_DIR = 'C:\\Users\\Public\\Loomy'

/** 登录态文件名。 */
export const AUTH_SESSION_FILE = 'auth-session.json'

// ---------------------------------------------------------------------------
// 客户端（Electron 桌面端）定位 / 启动 / 运行探测
// ---------------------------------------------------------------------------

/** 客户端可执行文件名。 */
export const CLIENT_EXE_NAME = 'Loomy.exe'

/**
 * 覆盖客户端可执行文件完整路径的环境变量。
 *
 * 客户端安装位置由安装器决定（本机实测 `D:\loomy\Loomy.exe`），注册表里既没有
 * App Paths 也没有卸载项，只能靠候选路径探测；探不到时用这个变量兜底。
 */
export const CLIENT_EXE_ENV = 'LOOMY_CLIENT_EXE'

/** 可执行文件定位结果缓存 TTL（探测要逐个 stat，命中/未命中都缓存）。 */
export const DEFAULT_LOCATE_TTL_MS = 60_000

/** 运行状态（tasklist）缓存 TTL —— status() 会被面板高频轮询，不能每次都起进程。 */
export const DEFAULT_RUNNING_TTL_MS = 15_000

/** tasklist 探测超时：探测失败一律当「未运行」，绝不能拖慢面板。 */
export const TASKLIST_TIMEOUT_MS = 3_000

/**
 * 面板「Loomy 客户端」页路径（宿主半注册的路由）。
 *
 * 用**相对路径**而不是绝对 URL：面板端口是用户可配的，插件拿不到，
 * 相对路径由前端按面板同源解析，不会写错端口。
 */
export const CLIENT_PAGE_PATH = '/router/api/loomy/client'

/** OpenCode 配置文件名（模型清单兜底来源）。 */
export const OPENCODE_CONFIG_FILE = 'opencode.json'

/** 上游能力的默认请求 UA（与客户端 opencode 运行时的 UA 不同，此处用自标识）。 */
export const USER_AGENT = 'dsh-router-loomy/0.1.0'

/**
 * 内置兜底模型清单 —— 摘自本机 opencode.json（provider.imodel.models）。
 *
 * context_length 由 token 换算为 **K**（core 约定，见 core router/types.ts 注释）；
 * type='image' 的模型输出为图片（图生图/文生图），dsh-router 走 chat 通道，
 * 会在 listModels 阶段过滤掉。
 */
export const BUILTIN_MODELS: LoomyModelInfo[] = [
  // 2026-11-07 实测 /models 现役目录（拉取失败时的兜底）。旧清单里的
  // deepseek-v4-flash-0731 等已下架，仍保留在下方仅作历史兼容参考。
  { id: 'spark-x2.6', name: 'Spark X2.6', type: 'chat', context_length: 1049, max_output_tokens: 384000, function_calling: true },
  { id: 'DeepSeek-V4.1-Flash', name: 'DeepSeek V4.1 Flash', type: 'chat', context_length: 1049, max_output_tokens: 384000, function_calling: true },
  { id: 'auto', name: '自动选择（上游）', type: 'chat', context_length: 1049, function_calling: true },
  { id: 'deepseek-v4-flash-0731', name: 'DeepSeek V4 Flash 0731（x3.0）', type: 'chat', context_length: 1049, max_output_tokens: 384000, function_calling: true },
  { id: 'MiniMax-M3', name: 'MiniMax M3 （x4.0）', type: 'chat', context_length: 1049, max_output_tokens: 512000, vision: true, function_calling: true },
  { id: 'Kimi-k2.6', name: 'Kimi k2.6 （x6.5）', type: 'chat', context_length: 262, max_output_tokens: 65536, vision: true, function_calling: true },
  { id: 'qwen-3.8-max', name: 'Qwen 3.8 Max (x12.0)', type: 'chat', context_length: 1000, max_output_tokens: 65536, function_calling: true },
  { id: 'GLM-5.3-Flash', name: 'GLM 5.3 Flash(x0.8)', type: 'chat', context_length: 1049, max_output_tokens: 131072, vision: true, function_calling: true },
  { id: 'qwen3.8-flash', name: 'qwen 3.8 flash（x0.8）', type: 'chat', context_length: 1000, max_output_tokens: 131072, vision: true, function_calling: true },
  { id: 'spark-x', name: 'Spark X2.5（x3.2）', type: 'chat', context_length: 262, max_output_tokens: 65536, function_calling: true },
  { id: 'doubao-seed-2.0-mini', name: 'Doubao Seed 2.0 mini（x0.8）', type: 'chat', context_length: 262, max_output_tokens: 131072, vision: true, function_calling: true },
  { id: 'mimo-v2.5', name: 'MiMo V2.5（x3.3）', type: 'chat', context_length: 1049, max_output_tokens: 131072, vision: true, function_calling: true },
  { id: 'qwen3.5-flash', name: 'Qwen3.5 Flash（x1.0）', type: 'chat', context_length: 1000, max_output_tokens: 65536, vision: true, function_calling: true },
  { id: 'doubao-seedream-5-lite', name: 'doubao-seedream-5-lite', type: 'image', context_length: 128, max_output_tokens: 131072 },
  { id: 'qwen-image-3.0-pro', name: 'qwen-image-3.0-pro', type: 'image' },
]
