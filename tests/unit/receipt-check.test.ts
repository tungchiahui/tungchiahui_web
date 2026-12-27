// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest'
import { checkReceipt, receiptOutcome } from '../../tools/ci/receipt-check'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})
it('reports safe transport details, invalid data and timeouts independently', async () => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {})
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      new Response('secret', { status: 522, headers: { 'eo-log-uuid': '17832831434210284493' } }),
    )
    .mockResolvedValueOnce(Response.json({ secret: 1 }, { headers: { 'eo-log-uuid': 'secret' } }))
    .mockRejectedValueOnce(new DOMException('secret', 'TimeoutError'))
    .mockRejectedValueOnce(new TypeError('secret'))
  vi.stubGlobal('fetch', request)
  for (const reason of ['http', 'invalid-receipt', 'timeout', 'network']) {
    expect(await checkReceipt(new URL('https://example.org'), 5)).toBeUndefined()
    expect(log).toHaveBeenLastCalledWith(expect.stringContaining('"reason":"' + reason + '"'))
  }
  expect(log.mock.calls[0]?.[0]).toContain('"status":522')
  expect(log.mock.calls[0]?.[0]).toContain('17832831434210284493')
  expect(JSON.stringify(log.mock.calls)).not.toContain('secret')
})
it('verifies every identity and keeps cancellation distinct', () => {
  const target = {
    gitSha: '1'.repeat(40),
    serviceSha: '2'.repeat(40),
    recoverySha: '3'.repeat(40),
    imageDigest: 'sha256:' + 'a'.repeat(64),
    version: 1,
    runId: 1,
    automatic: true,
  } as const
  const current = { ...target, manifestVersion: 2 } as const
  for (const state of ['pending', 'cancelled', 'failed'] as const)
    expect(receiptOutcome({ state, current }, target)).toBe(state)
  expect(receiptOutcome({ state: 'completed', current }, target)).toBe('deployed')
  for (const name of ['gitSha', 'serviceSha', 'recoverySha', 'imageDigest'])
    expect(
      receiptOutcome({ state: 'completed', current: { ...current, [name]: 'x' } }, target),
    ).toBe('identity-mismatch')
})
