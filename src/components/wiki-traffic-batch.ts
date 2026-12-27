type Listener = {
  key: string
  signal: AbortSignal
  resolve: (result: unknown) => void
  reject: (error: unknown) => void
}
const pending: Listener[] = []
let scheduled = false

// Coalesce only public summaries from the same visibility window. Never retain a result.
export function requestWikiCounts(key: string, signal: AbortSignal) {
  return new Promise<unknown>((resolve, reject) => {
    pending.push({ key, signal, resolve, reject })
    if (!scheduled) {
      scheduled = true
      setTimeout(flush, 24)
    }
  })
}

function flush() {
  scheduled = false
  const listeners = pending.splice(0).filter((item) => {
    if (!item.signal.aborted) return true
    item.reject(item.signal.reason)
    return false
  })
  while (listeners.length) void send(listeners.splice(0, 12))
}

async function send(group: Listener[]) {
  const controller = new AbortController()
  const cancel = () => {
    if (group.every((item) => item.signal.aborted)) controller.abort()
  }
  for (const item of group) item.signal.addEventListener('abort', cancel)
  try {
    const wikis = [...new Set(group.map((item) => item.key))]
    const response = await fetch('/api/traffic', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ wikis }),
      signal: controller.signal,
    })
    if (!response.ok) throw new Error('unavailable')
    const result: unknown = await response.json()
    if (!result || typeof result !== 'object') throw new Error('invalid batch')
    for (const item of group) item.resolve(Reflect.get(result, item.key))
  } catch (error: unknown) {
    for (const item of group) item.reject(error)
  } finally {
    for (const item of group) item.signal.removeEventListener('abort', cancel)
  }
}
