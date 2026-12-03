/**
 * HTTP 传输层单测 —— 重点是 assertOk 的错误路径。
 *
 * 回归背景（dsh 启动期 fatal load failure）：
 *   `response.body?.cancel()` 返回的是 Promise。当非 2xx 响应体的 text() 读取失败时，
 *   body 仍被内部 reader 锁住，此时 cancel() 给出的是「已拒绝的 Promise」而不是同步抛出。
 *   只包一层 try/catch 而不 await，这个拒绝就无人接管 → 升级为 unhandledRejection
 *   → 直接打挂宿主进程：
 *     TypeError [ERR_INVALID_STATE]: Invalid state: ReadableStream is locked
 *   运行：npm test
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { assertResponseOk, sendRequestWithBusyRetry } from './http.ts'
import { UpstreamHttpError } from './errors.ts'

/** 上游真实的「繁忙」429 报文（2026-12-03 实测）。 */
const BUSY_429 = JSON.stringify({
  error: {
    message: '模型服务当前繁忙，请稍候',
    type: 'rate_limit_error',
    param: null,
    code: 429,
    metadata: { provider_name: 'iflytek-spark-loomy-2' },
  },
})

/** 用桩 fetch 跑一次 sendRequestWithBusyRetry，返回调用次数与结果。 */
async function runWithStubFetch(
  responder: (call: number) => Response,
): Promise<{ calls: number; result: Response | unknown; retries: number[] }> {
  const original = globalThis.fetch
  let calls = 0
  globalThis.fetch = (async () => {
    calls += 1
    return responder(calls)
  }) as typeof fetch
  const retries: number[] = []
  try {
    const result = await sendRequestWithBusyRetry(
      { url: 'https://example.invalid/v1/chat/completions', method: 'POST', headers: {}, body: '{}' },
      (_attempt, delay) => retries.push(delay),
      [1, 1],
    )
    return { calls, result, retries }
  } catch (err) {
    return { calls, result: err, retries }
  } finally {
    globalThis.fetch = original
  }
}

test('429 繁忙时退避重试，最终成功', async () => {
  const { calls, result, retries } = await runWithStubFetch((n) =>
    n <= 2 ? new Response(BUSY_429, { status: 429 }) : new Response('{"ok":true}', { status: 200 }),
  )
  assert.equal(calls, 3, '两次 429 + 一次成功 = 3 次调用')
  assert.deepEqual(retries, [1, 1], '每次 429 都按给定延迟重试')
  assert.ok(result instanceof Response)
  assert.equal((result as Response).status, 200)
})

test('429 繁忙且重试用尽时抛 UpstreamHttpError', async () => {
  const { calls, result } = await runWithStubFetch(() => new Response(BUSY_429, { status: 429 }))
  assert.equal(calls, 3, '首次 + 2 次重试后放弃')
  assert.ok(result instanceof UpstreamHttpError)
  assert.equal((result as UpstreamHttpError).status, 429)
})

test('非「繁忙」形态的 4xx 不重试，直接抛出', async () => {
  const { calls, result, retries } = await runWithStubFetch(() => new Response('{"error":"积分不足"}', { status: 402 }))
  assert.equal(calls, 1, '配额类错误立刻上报，不白等')
  assert.deepEqual(retries, [])
  assert.ok(result instanceof UpstreamHttpError)
  assert.equal((result as UpstreamHttpError).status, 402)
})

/** 造一个「非 2xx 且 body 读取会失败」的 Response（复现上游连接中断的形态）。 */
function failingBodyResponse(status: number): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.error(new Error('stream boom'))
    },
  })
  return new Response(stream, { status })
}

test('assertResponseOk 非 2xx 且 body 读取失败时不泄漏 unhandledRejection', async () => {
  const leaked: unknown[] = []
  const onUnhandled = (reason: unknown): void => {
    leaked.push(reason)
  }
  process.on('unhandledRejection', onUnhandled)
  try {
    const response = failingBodyResponse(500)
    await assert.rejects(() => assertResponseOk(response), UpstreamHttpError)
    // 排空队列，让潜在的未处理拒绝有机会浮出来
    await new Promise((resolve) => setTimeout(resolve, 20))
    assert.equal(leaked.length, 0, `不应有未处理的 rejection，实际：${String(leaked[0])}`)
  } finally {
    process.off('unhandledRejection', onUnhandled)
  }
})

test('assertResponseOk 非 2xx 时抛出带状态码与报文原文的 UpstreamHttpError', async () => {
  const response = new Response('{"code":"100002","desc":"缺少 token"}', {
    status: 401,
    headers: { 'content-type': 'application/json' },
  })
  let caught: unknown = null
  try {
    await assertResponseOk(response)
  } catch (err) {
    caught = err
  }
  assert.ok(caught instanceof UpstreamHttpError)
  assert.equal(caught.status, 401)
  assert.match(caught.bodyText, /缺少 token/)
})

test('assertResponseOk 2xx 时直接返回', async () => {
  await assertResponseOk(new Response('{}', { status: 200 }))
})
