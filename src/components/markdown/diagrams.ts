import { button, compact, type installCode, save } from './controls'
import { engines } from './engine'
import { png, safeDrawing } from './svg'

type Block = NonNullable<ReturnType<typeof installCode>>

export function installDiagrams(blocks: Block[], signal: AbortSignal) {
  const render = engines(signal)
  const visible = new Set<Element>()
  const refresh = new Map<Element, () => void>()
  const observer =
    typeof IntersectionObserver === 'undefined'
      ? null
      : new IntersectionObserver(
          (entries) => {
            for (const entry of entries) {
              if (entry.isIntersecting) {
                visible.add(entry.target)
                refresh.get(entry.target)?.()
              } else visible.delete(entry.target)
            }
          },
          { rootMargin: '250px' },
        )
  const theme = new MutationObserver(() => {
    for (const item of visible) refresh.get(item)?.()
  })
  theme.observe(document.documentElement, { attributeFilter: ['class'] })
  signal.addEventListener(
    'abort',
    () => {
      theme.disconnect()
      observer?.disconnect()
      refresh.clear()
      visible.clear()
    },
    { once: true },
  )
  for (const [i, block] of blocks.entries()) {
    const { wrapper, toolbar, pre, control, wrap, labels, format, source, dialog } = block
    const status = document.createElement('span')
    status.className = 'md-status'
    status.setAttribute('role', 'status')
    const viewport = document.createElement('div')
    viewport.className = 'md-viewport'
    viewport.hidden = true
    const surface = document.createElement('div')
    surface.className = 'md-surface'
    surface.setAttribute('aria-label', `${format} ${labels.chart}`)
    surface.setAttribute('role', 'img')
    viewport.append(surface)
    wrapper.append(status, viewport)
    const actions = document.createElement('div')
    actions.className = 'md-chart-actions'
    actions.hidden = true
    let drawing: ReturnType<typeof safeDrawing> | undefined
    let dark: boolean | undefined
    let original = false
    let scale = 1
    let generation = 0
    const mode = button(
      labels.original,
      () => {
        original = !original
        display()
      },
      signal,
    )
    mode.hidden = true
    toolbar.insertBefore(mode, control)
    toolbar.insertBefore(actions, control)
    function display() {
      mode.textContent = original ? labels.preview : labels.original
      mode.hidden = !drawing
      pre.hidden = Boolean(drawing && !original)
      wrap.hidden = pre.hidden
      viewport.hidden = actions.hidden = !pre.hidden
    }
    function zoom(value: number, x = viewport.clientWidth / 2, y = viewport.clientHeight / 2) {
      const next = Math.min(8, Math.max(0.25, value))
      const ratio = next / scale
      scale = next
      const width = drawing?.width ?? 0
      surface.style.width = `max(${scale * 100}%, ${Math.min(width, 600) * scale}px)`
      surface.style.maxWidth = `${Math.max(420, width) * scale}px`
      viewport.scrollTo((viewport.scrollLeft + x) * ratio - x, (viewport.scrollTop + y) * ratio - y)
    }
    function reset() {
      zoom(1)
      viewport.scrollTo(0, 0)
    }
    actions.append(
      compact(
        button(labels.zoomOut, () => zoom(scale / 1.25), signal),
        '−',
      ),
      compact(
        button(labels.zoomIn, () => zoom(scale * 1.25), signal),
        '+',
      ),
      compact(button(labels.reset, reset, signal), '↺'),
      compact(
        button(
          labels.svg,
          () => {
            if (drawing) save(new Blob([drawing.xml], { type: 'image/svg+xml' }), `${format}.svg`)
          },
          signal,
        ),
        'SVG',
      ),
      compact(
        button(
          labels.png,
          () => {
            if (drawing)
              void png(drawing, format).catch(() => {
                status.textContent = labels.failed
                original = true
                display()
              })
          },
          signal,
        ),
        'PNG',
      ),
    )
    let moved = false
    const pointers = new Map<number, PointerEvent>()
    function distance() {
      const [a, b] = pointers.values()
      return a && b ? Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) : 0
    }
    viewport.addEventListener(
      'click',
      () => {
        if (!moved && !dialog.open) control.click()
      },
      { signal },
    )
    viewport.addEventListener(
      'wheel',
      (e) => {
        if (!dialog.open) return
        e.preventDefault()
        const rect = viewport.getBoundingClientRect()
        zoom(scale * Math.exp(-e.deltaY * 0.002), e.clientX - rect.left, e.clientY - rect.top)
      },
      { passive: false, signal },
    )
    viewport.addEventListener(
      'pointerdown',
      (event) => {
        moved = false
        if (!dialog.open) return
        viewport.setPointerCapture(event.pointerId)
        pointers.set(event.pointerId, event)
      },
      { signal },
    )
    viewport.addEventListener(
      'pointermove',
      (event) => {
        const old = pointers.get(event.pointerId)
        if (!old) return
        const before = distance()
        pointers.set(event.pointerId, event)
        moved = true
        if (before > 0) zoom((scale * distance()) / before)
        else viewport.scrollBy(old.clientX - event.clientX, old.clientY - event.clientY)
      },
      { signal },
    )
    viewport.addEventListener('lostpointercapture', (event) => pointers.delete(event.pointerId), {
      signal,
    })
    dialog.addEventListener(
      'close',
      () => {
        pointers.clear()
        reset()
      },
      { signal },
    )
    async function update() {
      const next = document.documentElement.classList.contains('dark')
      if (dark === next || signal.aborted) return
      dark = next
      const version = ++generation
      const stale = () => version !== generation || signal.aborted
      status.textContent = labels.loading
      try {
        const svg = await render(format, { source, dark: next, id: `chart${i}` }, stale)
        if (stale()) return
        const result = safeDrawing(svg, format, next)
        if (format === 'vega') {
          const shadow = surface.shadowRoot ?? surface.attachShadow({ mode: 'open' })
          result.root.style.width = '100%'
          result.root.style.height = 'auto'
          result.root.style.display = 'block'
          shadow.replaceChildren(result.root)
        } else {
          const img = new Image()
          img.alt = surface.getAttribute('aria-label') ?? ''
          img.src = result.url
          img.draggable = false
          await img.decode()
          if (stale()) return
          surface.replaceChildren(img)
        }
        drawing = result
        status.textContent = ''
        display()
        zoom(scale)
      } catch {
        if (stale()) return
        drawing = undefined
        status.textContent = labels.failed
        display()
      }
    }
    refresh.set(wrapper, () => void update())
    if (observer) observer.observe(wrapper)
    else {
      visible.add(wrapper)
      void update()
    }
  }
}
