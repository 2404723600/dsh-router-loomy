/**
 * 429「繁忙」判定与 resetAt 回传的回归测试。
 *
 * 背景（2026-12-03 实测）：Loomy 上游单账号并发上限约 5，第 6 个并发立刻回
 *
 *   HTTP 429 {"error":{"message":"模型服务当前繁忙，请稍候",
 *                      "type":"rate_limit_error","code":429}}
 *
 * 没有任何 Retry-After。插件若只报 `rate_limit` 而不给 resetAt，核心会按
 * 指数退避（2s→4s→…→5min）关死这个号 —— 单账号供应商于是长期 503。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { BUSY_RESET_HINT_MS } from './constants.ts'
import { isBusyRateLimit, stateFromStatus, toStateAndMessage, UpstreamHttpError } from './errors.ts'

const BUSY_BODY = JSON.stringify({
  error: {
    message: '模型服务当前繁忙，请稍候',
    type: 'rate_limit_error',
    param: null,
    code: 429,
    metadata: { provider_name: 'iflytek-spark-loomy-2' },
  },
})

test('isBusyRateLimit 认出上游真实的繁忙 429', () => {
  assert.equal(isBusyRateLimit(new UpstreamHttpError(429, BUSY_BODY)), true)
  // 空报文按繁忙处理：宁可短暂重试，也不要把号关几分钟
  assert.equal(isBusyRateLimit(new UpstreamHttpError(429, '')), true)
})

test('isBusyRateLimit 不误伤非 429 与配额类错误', () => {
  assert.equal(isBusyRateLimit(new UpstreamHttpError(402, '积分不足')), false)
  assert.equal(isBusyRateLimit(new UpstreamHttpError(401, '缺少 token')), false)
  assert.equal(isBusyRateLimit(new Error('boom')), false)
})

test('繁忙 429 回传短 resetAt，避免核心指数退避到 5 分钟', () => {
  const before = Date.now()
  const r = toStateAndMessage(new UpstreamHttpError(429, BUSY_BODY))
  assert.equal(r.state, 'rate_limit')
  assert.match(r.message, /模型服务当前繁忙/)
  assert.equal(typeof r.resetAt, 'number')
  const delta = (r.resetAt ?? 0) - before
  assert.ok(delta >= BUSY_RESET_HINT_MS - 50 && delta <= BUSY_RESET_HINT_MS + 2_000, `resetAt 偏移异常：${delta}`)
})

test('非繁忙错误不带 resetAt（交给核心按状态表处置）', () => {
  assert.equal(toStateAndMessage(new UpstreamHttpError(402, '积分不足')).resetAt, undefined)
  assert.equal(toStateAndMessage(new Error('fetch failed')).resetAt, undefined)
})

test('stateFromStatus 的映射保持不变', () => {
  assert.equal(stateFromStatus(429), 'rate_limit')
  assert.equal(stateFromStatus(401), 'session_dead')
  assert.equal(stateFromStatus(402), 'quota')
  assert.equal(stateFromStatus(404), 'unavailable')
})
