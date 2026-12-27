import { z } from 'zod'
import {
  type PublishedRelease,
  publicReleaseReceiptSchema,
} from '../../src/host-release/publication-contracts'

const schema = z.object({
  current: publicReleaseReceiptSchema.nullable(),
  state: z.enum(['completed', 'pending', 'failed', 'cancelled']),
})
export type Receipt = z.infer<typeof schema>

export function receiptOutcome(receipt: Receipt, target: PublishedRelease) {
  if (receipt.state !== 'completed') return receipt.state
  const current = receipt.current
  return current?.gitSha === target.gitSha &&
    current.imageDigest === target.imageDigest &&
    current.serviceSha === target.serviceSha &&
    current.recoverySha === target.recoverySha
    ? 'deployed'
    : 'identity-mismatch'
}

export async function checkReceipt(url: URL, publicationId?: number) {
  const start = performance.now()
  let response: Response | undefined
  try {
    response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(15000) })
    if (response.ok) return schema.parse(await response.json())
    await response.body?.cancel()
  } catch (error: unknown) {
    return unavailable(
      error instanceof Error && ['TimeoutError', 'AbortError'].includes(error.name)
        ? 'timeout'
        : response?.ok
          ? 'invalid-receipt'
          : response
            ? 'http'
            : 'network',
    )
  }
  return unavailable('http')

  function unavailable(reason: string) {
    const uuid = response?.headers.get('eo-log-uuid')
    console.log(
      JSON.stringify({
        publicationId,
        state: 'receipt-unavailable',
        reason,
        status: response?.status,
        durationMs: Math.round(performance.now() - start),
        edgeRequestId: uuid && /^\d{1,32}$/u.test(uuid) ? uuid : undefined,
      }),
    )
    return undefined
  }
}
