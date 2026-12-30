import type { Block, Labels } from './controls'

export type LineRange = [number, number]
export function rangeText(lines: string[], [start, end]: LineRange) {
  return lines.slice(Math.min(start, end), Math.max(start, end) + 1).join('\n')
}

// The gutter is excluded from pre.textContent, clipboard text and downloads.
// Delegate events so a long example has a single set of handlers.
export function installLines(
  block: Block,
  labels: Labels,
  select: (range: LineRange | undefined) => void,
  copy: (text: string) => void,
) {
  const { pre, lines, start } = block
  const code = pre.querySelector('code')
  if (!code) return
  const controller = new AbortController()
  const { signal } = controller
  let rows = Array.from(code.querySelectorAll<HTMLElement>(':scope > .line'))
  const plain = !rows.length
  if (plain) {
    const fragment = document.createDocumentFragment()
    rows = lines.map((text, index) => {
      const row = document.createElement('span')
      row.className = 'line'
      row.textContent = text
      fragment.append(row)
      if (index < lines.length - 1 || block.source.endsWith('\n')) fragment.append('\n')
      return row
    })
    code.replaceChildren(fragment)
  }
  let anchor: number | undefined
  let last = 0
  const offset = Number(start ?? 1)
  const buttons = rows.map((row, i) => {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'md-line-number'
    button.tabIndex = i === 0 ? 0 : -1
    button.dataset.index = String(i)
    button.dataset.number = String(offset + i)
    button.title = labels.lineHint.replace('{line}', String(offset + i))
    button.setAttribute('aria-label', button.title)
    row.prepend(button)
    return button
  })
  function choose(i: number, extend: boolean) {
    if (!buttons[i]) return
    buttons[last]?.setAttribute('tabindex', '-1')
    buttons[i].tabIndex = 0
    last = i
    if (!extend || anchor === undefined) anchor = i
    const lo = Math.min(anchor, i)
    const hi = Math.max(anchor, i)
    rows.forEach((row, index) => {
      row.classList.toggle('md-selected', index >= lo && index <= hi)
    })
    select([anchor, i])
  }
  function clear() {
    anchor = undefined
    for (const row of rows) row.classList.remove('md-selected')
    select(undefined)
  }
  function indexOf(event: Event) {
    const target = event.target
    return target instanceof HTMLButtonElement && target.classList.contains('md-line-number')
      ? Number(target.dataset.index)
      : -1
  }
  code.addEventListener(
    'click',
    (event) => {
      const i = indexOf(event)
      if (i < 0) return
      if (event.detail === 2) {
        copy(lines[i] ?? '')
        clear()
        return
      }
      if (i === anchor && last === i && !event.shiftKey) {
        clear()
        return
      }
      choose(i, event.shiftKey || anchor === last)
    },
    { signal },
  )
  code.addEventListener(
    'keydown',
    (event) => {
      const i = indexOf(event)
      if (i < 0) return
      if (event.key === 'Escape' && anchor !== undefined) {
        event.preventDefault()
        clear()
        return
      }
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
      event.preventDefault()
      if (event.shiftKey && anchor === undefined) anchor = i
      const next = i + (event.key === 'ArrowDown' ? 1 : -1)
      choose(next, event.shiftKey)
      buttons[next]?.focus()
    },
    { signal },
  )
  pre.style.setProperty(
    '--gutter',
    `${String(Math.max(2, String(offset + rows.length - 1).length))}ch`,
  )
  pre.classList.add('md-numbered')
  return () => {
    controller.abort()
    pre.style.removeProperty('--gutter')
    pre.classList.remove('md-numbered')
    for (const button of buttons) button.remove()
    for (const row of rows) row.classList.remove('md-selected')
    if (plain) code.textContent = block.source
  }
}
