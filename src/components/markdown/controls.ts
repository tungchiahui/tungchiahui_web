import type { messagesForLocale } from '@/i18n/messages'

export type Labels = ReturnType<typeof messagesForLocale>['Markdown']
export function save(blob: Blob, filename: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = filename
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(link.href), 2000)
}

export async function copyReaderText(text: string, parent: HTMLElement = document.body) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const textarea = document.createElement('textarea')
    const focused = document.activeElement
    try {
      textarea.value = text
      textarea.style.position = 'fixed'
      textarea.style.opacity = '0'
      parent.append(textarea)
      textarea.select()
      return document.execCommand('copy') === true
    } catch {
      return false
    } finally {
      textarea.remove()
      if (focused instanceof HTMLElement) focused.focus({ preventScroll: true })
    }
  }
}

export type ChartActions = {
  original: boolean
  scale: number
  showSource: (original: boolean) => void
  reset: () => void
  zoom: (next: number) => void
  svg: () => void
  png: () => void
}

export function installCode(pre: HTMLPreElement, signal: AbortSignal) {
  const fence = pre.closest<HTMLElement>('.md-fence')?.dataset
  const languageClass = Array.from(pre.querySelector('code')?.classList ?? []).find((c) =>
    c.startsWith('language-'),
  )
  const language = (fence?.language || languageClass?.slice(9) || 'code').toUpperCase()
  const source = pre.textContent ?? ''
  const lines = source.replace(/\n$/, '').split('\n')
  const title = fence?.title
  const filename = (title || language.toLowerCase())
    .replace(/[^\p{L}\p{N}_ .-]/gu, '_')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 120)
  const wrapper = document.createElement('div')
  wrapper.className = 'code-block'
  const toolbar = document.createElement('div')
  toolbar.className = 'code-toolbar'
  const footer = document.createElement('div')
  footer.className = 'md-footer'
  const overlay = document.createElement('div')
  overlay.className = 'md-chart-actions'
  const dialog = document.createElement('dialog')
  dialog.className = 'md-preview'
  pre.before(wrapper, dialog)
  wrapper.append(toolbar, pre, footer, overlay)
  const anchor = document.createComment('preview')
  function restore() {
    if (!anchor.parentNode) return
    anchor.replaceWith(wrapper)
    if (!signal.aborted)
      toolbar.querySelector<HTMLButtonElement>('.md-full')?.focus({ preventScroll: true })
  }
  dialog.addEventListener('close', restore, { signal })
  dialog.addEventListener(
    'click',
    (e) => {
      if (e.target === dialog) dialog.close()
    },
    { signal },
  )
  signal.addEventListener(
    'abort',
    () => {
      if (dialog.open) dialog.close()
      restore()
      dialog.remove()
      pre.hidden = false
      wrapper.replaceWith(pre)
    },
    { once: true },
  )
  return {
    id: crypto.getRandomValues(new Uint32Array(1))[0],
    wrapper,
    toolbar,
    dialog,
    pre,
    footer,
    overlay,
    title,
    source,
    language,
    lines,
    format: fence?.diagram,
    start: fence?.lines,
    folded:
      !fence?.diagram && (fence?.fold === 'yes' || (fence?.fold !== 'no' && lines.length > 80)),
    notify: (_actions: ChartActions | undefined) => {},
    fullscreen() {
      if (dialog.open) dialog.close()
      else {
        wrapper.before(anchor)
        dialog.append(wrapper)
        dialog.showModal()
        wrapper.dispatchEvent(new Event('md-fullscreen'))
        toolbar.querySelector<HTMLButtonElement>('.md-full')?.focus({ preventScroll: true })
      }
    },
    download() {
      save(
        new Blob([source], { type: 'text/plain;charset=utf-8' }),
        title &&
          /\.(?:cpp|cc|c|h|hpp|py|rs|sh|txt|ts|json|yaml|yml|tex|xml|urdf|msg|srv|action|md|dot|mmd)$/i.test(
            filename,
          )
          ? filename
          : `${filename || 'code'}.txt`,
      )
    },
  }
}
export type Block = ReturnType<typeof installCode>
