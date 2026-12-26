import { request as httpRequest, type IncomingMessage } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { isIP } from 'node:net'

type Phase = 'dns' | 'connect' | 'tls' | 'headers' | 'body' | 'complete'
export type PathProbe = Readonly<{
  durationMs: number
  ok: boolean
  status: number | null
  phase: Phase
  trace: string | null
  timeout: boolean
}>

export function requestProbe(
  url: string,
  servername?: string,
  ca?: Buffer,
  timeout = 5000,
): Promise<PathProbe> {
  const started = performance.now()
  const target = new URL(url)
  const secure = target.protocol === 'https:'
  let phase: Phase = isIP(target.hostname) ? 'connect' : 'dns'
  return new Promise((resolve) => {
    let status: number | null = null
    let trace: string | null = null
    let finished = false
    const finish = (timedOut = false) => {
      if (finished) return
      finished = true
      clearTimeout(deadline)
      resolve({
        durationMs: performance.now() - started,
        status,
        phase,
        trace,
        timeout: timedOut,
        ok: phase === 'complete' && status !== null && status >= 200 && status < 400,
      })
    }
    const receive = (response: IncomingMessage) => {
      status = response.statusCode ?? null
      const id = response.headers['eo-log-uuid']
      if (typeof id === 'string' && /^[0-9a-z-]{1,80}$/iu.test(id)) trace = id
      phase = 'body'
      response.once('error', () => finish())
      response.once('aborted', () => finish())
      response.once('end', () => {
        phase = 'complete'
        finish()
      })
      response.resume()
    }
    const options = {
      headers: { host: servername ?? target.hostname, 'user-agent': 'tungchiahui-readiness/1' },
      method: 'GET',
    }
    const request = secure
      ? httpsRequest(
          target,
          { ...options, ...(ca ? { ca } : {}), servername: servername ?? target.hostname },
          receive,
        )
      : httpRequest(target, options, receive)
    const deadline = setTimeout(() => {
      finish(true)
      request.destroy()
    }, timeout)
    request.once('socket', (socket) => {
      if (!socket.connecting) {
        phase = 'headers'
        return
      }
      socket.once('lookup', (error) => {
        if (!error) phase = 'connect'
      })
      socket.once('connect', () => {
        phase = secure ? 'tls' : 'headers'
      })
      if (secure)
        socket.once('secureConnect', () => {
          phase = 'headers'
        })
    })
    request.once('error', () => finish())
    request.end()
  })
}
