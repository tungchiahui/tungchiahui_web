import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import { publishedDeploymentSchema } from '../../src/host-release/publication-contracts'
import { githubReleaseRequest } from './github-publications'

import { checkReceipt, receiptOutcome } from './receipt-check'

async function main() {
  const token = z.string().min(1).parse(process.env.GITHUB_TOKEN)
  const deployments = z
    .array(z.unknown())
    .parse(await githubReleaseRequest('deployments?environment=production&per_page=20', token))
  const candidates = deployments
    .map((d) => publishedDeploymentSchema.safeParse(d))
    .filter((d) => d.success)
    .map((d) => d.data)
  const deadline = Date.now() + 10 * 60 * 1000
  const pending = new Set<number>()
  for (const deployment of candidates) {
    const statuses = z
      .array(z.object({ state: z.string() }))
      .parse(await githubReleaseRequest(`deployments/${deployment.id}/statuses?per_page=1`, token))
    if (statuses[0]?.state === 'pending' || statuses[0]?.state === 'in_progress')
      pending.add(deployment.id)
  }
  // Reconcile the active receipt even after a manual rollback or an earlier status timeout.
  const currentReceipt = await checkReceipt(
    new URL('https://www.tungchiahui.cn/api/ops/releases/status'),
  )
  const active = candidates.find(
    (deployment) =>
      currentReceipt?.current?.gitSha === deployment.payload.gitSha &&
      currentReceipt.current.imageDigest === deployment.payload.imageDigest &&
      currentReceipt.current.serviceSha === deployment.payload.serviceSha &&
      currentReceipt.current.recoverySha === deployment.payload.recoverySha,
  )
  if (active) {
    const statuses = z
      .array(z.object({ state: z.string() }))
      .parse(await githubReleaseRequest(`deployments/${active.id}/statuses?per_page=1`, token))
    if (statuses[0]?.state !== 'success')
      await githubReleaseRequest(`deployments/${active.id}/statuses`, token, {
        state: 'success',
        description: 'Current server convergence receipt verified',
        environment_url: 'https://www.tungchiahui.cn',
        auto_inactive: true,
      })
    pending.delete(active.id)
  }
  let failed = false
  do {
    for (const deployment of candidates.filter((d) => pending.has(d.id))) {
      if (Date.now() > deadline) break
      const url = new URL('https://www.tungchiahui.cn/api/ops/releases/status')
      url.searchParams.set('sha', deployment.payload.gitSha)
      url.searchParams.set('digest', deployment.payload.imageDigest)
      const receipt = await checkReceipt(url, deployment.id)
      if (!receipt) continue
      const outcome = receiptOutcome(receipt, deployment.payload)
      if (outcome === 'pending') continue
      const success = outcome === 'deployed'
      await githubReleaseRequest(`deployments/${deployment.id}/statuses`, token, {
        state: success ? 'success' : 'failure',
        description: success
          ? 'Server convergence and deployment receipt verified'
          : `Deployment: ${outcome}. Inspect authenticated operations status`,
        environment_url: 'https://www.tungchiahui.cn',
        auto_inactive: success,
      })
      pending.delete(deployment.id)
      failed ||= !success
      console.log(JSON.stringify({ publicationId: deployment.id, state: outcome }))
    }
    if (pending.size > 0 && Date.now() < deadline) await delay(15000)
  } while (pending.size > 0 && Date.now() < deadline)
  if (pending.size > 0)
    console.log(`::warning::${pending.size} publication(s) await a later production receipt check`)
  if (failed) process.exitCode = 1
}
void main().catch(() => {
  console.error('Production receipt reconciliation failed')
  process.exitCode = 1
})
