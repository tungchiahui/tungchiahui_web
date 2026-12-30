// @vitest-environment node

import { once } from 'node:events'
import { createServer } from 'node:http'
import { expect, it } from 'vitest'
import { requestProbe } from '../../services/observability-agent/probe'

it('distinguishes edge responses from header and body timeouts', async () => {
  const server = createServer((req, res) => {
    if (req.url === '/slow') return
    if (req.url === '/body') {
      res.write('pending')
      return
    }
    res.writeHead(522, { 'eo-log-uuid': '15976365677820419673' }).end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Missing port')
    const base = 'http://127.0.0.1:' + address.port
    expect(await requestProbe(base)).toMatchObject({
      status: 522,
      ok: false,
      trace: '15976365677820419673',
      phase: 'complete',
      timeout: false,
    })
    expect(await requestProbe(base + '/slow', undefined, undefined, 500)).toMatchObject({
      status: null,
      ok: false,
      phase: 'headers',
      timeout: true,
    })
    expect(await requestProbe(base + '/body', undefined, undefined, 500)).toMatchObject({
      status: 200,
      ok: false,
      phase: 'body',
      timeout: true,
    })
  } finally {
    server.closeAllConnections()
    server.close()
  }
})
