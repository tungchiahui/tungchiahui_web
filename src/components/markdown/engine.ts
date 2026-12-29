import { type DiagramFormat, formats, maxDiagramLength } from '@/diagrams/formats'
import type { DiagramInput } from '@/diagrams/worker'

// One serial queue per engine per reader. A timed-out layout cannot block
// subsequent fences. Nothing is retained across navigation or account changes.
export function engines(signal: AbortSignal) {
  const pool = new Map<DiagramFormat, ReturnType<typeof queue>>()
  function queue(format: DiagramFormat) {
    let worker: Worker | undefined
    let tail = Promise.resolve()
    let cancel: (() => void) | undefined
    signal.addEventListener(
      'abort',
      () => {
        cancel?.()
        worker?.terminate()
      },
      { once: true },
    )
    return (input: DiagramInput, stale: () => boolean) => {
      const job = tail.then(
        () =>
          new Promise<string>((resolve, reject) => {
            if (signal.aborted || stale()) return reject()
            worker ??= new Worker(`/markdown-workers/${format}.mjs`, {
              type: 'module',
              name: format,
            })
            const current = worker
            const stop = () => {
              current.terminate()
              worker = undefined
              finish(null)
            }
            const timer = window.setTimeout(stop, 12000)
            function finish(result: unknown) {
              clearTimeout(timer)
              cancel = undefined
              current.onerror = null
              current.onmessage = null
              if (typeof result === 'string') resolve(result)
              else reject()
            }
            cancel = stop
            current.onmessage = ({ data }: MessageEvent<unknown>) => finish(data)
            current.onerror = stop
            current.postMessage(input)
          }),
      )
      tail = job.then(
        () => {},
        () => {},
      )
      return job
    }
  }
  return (format: string, input: DiagramInput, stale: () => boolean) => {
    if (!Object.hasOwn(formats, format) || input.source.length > maxDiagramLength)
      throw new Error('diagram_limit')
    const key = format as DiagramFormat
    const execute = pool.get(key) ?? queue(key)
    pool.set(key, execute)
    return execute(input, stale)
  }
}
