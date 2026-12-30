import type { messagesForLocale } from '@/i18n/messages'

export type Labels = ReturnType<typeof messagesForLocale>['Markdown']
export function button(label: string, action: () => void, signal: AbortSignal) {
  const control = document.createElement('button')
  control.type = 'button'
  control.className = 'md-control'
  control.textContent = label
  control.addEventListener('click', action, { signal })
  return control
}
export function compact(control: HTMLButtonElement, icon: string) {
  control.title = control.textContent ?? ''
  control.setAttribute('aria-label', control.title)
  control.textContent = icon
  control.classList.add('md-icon')
  return control
}
export function save(blob: Blob, filename: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = filename
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(link.href), 2000)
}

// A modal uses the same DOM, preserving scroll, highlighting and the rendered SVG.
export function preview(wrapper: HTMLElement, labels: Labels, signal: AbortSignal) {
  const dialog = document.createElement('dialog')
  dialog.className = 'md-preview'
  dialog.setAttribute('aria-label', labels.full)
  wrapper.after(dialog)
  const anchor = document.createComment('preview')
  const control = button(
    labels.full,
    () => {
      if (dialog.open) {
        dialog.close()
        return
      }
      wrapper.before(anchor)
      dialog.append(wrapper)
      control.textContent = labels.exit
      dialog.showModal()
    },
    signal,
  )
  function restore() {
    if (!anchor.parentNode) return
    anchor.replaceWith(wrapper)
    control.textContent = labels.full
    if (!signal.aborted) control.focus({ preventScroll: true })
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
    },
    { once: true },
  )
  return { dialog, control }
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

export function installCode(
  pre: HTMLPreElement,
  labels: Labels | undefined,
  copyLabel: string,
  copied: string,
  signal: AbortSignal,
) {
  const fence = pre.closest<HTMLElement>('.md-fence')?.dataset
  const cls = Array.from(pre.querySelector('code')?.classList ?? []).find((c) =>
    c.startsWith('language-'),
  )
  const language = (fence?.language || cls?.slice(9) || 'code').toUpperCase()
  const wrapper = document.createElement('div')
  wrapper.className = 'code-block'
  pre.before(wrapper)
  const toolbar = document.createElement('div')
  toolbar.className = 'code-toolbar'
  const name = document.createElement('span')
  name.className = 'code-language'
  name.textContent = fence?.title || language
  name.dataset.codeLanguage = language
  const source = pre.textContent ?? ''
  let timer = 0
  const copy = button(
    copyLabel,
    async () => {
      const ok = await copyReaderText(source, wrapper)
      if (signal.aborted) return
      copy.textContent = ok ? copied : (labels?.copyFailed ?? copyLabel)
      clearTimeout(timer)
      timer = window.setTimeout(() => {
        copy.textContent = copyLabel
      }, 1500)
    },
    signal,
  )
  copy.className = 'code-copy-button'
  toolbar.append(name, copy)
  wrapper.append(toolbar, pre)
  const modal = labels ? preview(wrapper, labels, signal) : undefined
  signal.addEventListener(
    'abort',
    () => {
      clearTimeout(timer)
      pre.hidden = false
      pre.classList.remove('md-numbered')
      pre.style.removeProperty('counter-reset')
      wrapper.replaceWith(pre)
    },
    { once: true },
  )
  if (labels && modal) {
    const { dialog, control } = modal
    const wrap = button(
      labels.wrap,
      () => wrap.setAttribute('aria-pressed', String(wrapper.classList.toggle('md-wrap'))),
      signal,
    )
    wrap.setAttribute('aria-pressed', 'false')
    const filename = fence?.title
      ?.replace(/[^\p{L}\p{N}_ .-]/gu, '_')
      .replace(/^\.+/, '')
      .trim()
    const download = button(
      labels.download,
      () =>
        save(
          new Blob([source], { type: 'text/plain;charset=utf-8' }),
          filename &&
            /\.(?:cpp|cc|c|h|hpp|py|rs|sh|txt|ts|json|yaml|yml|tex|xml|urdf|msg|srv|action|md|dot|mmd)$/i.test(
              filename,
            )
            ? filename
            : `${filename || language.toLowerCase()}.txt`,
        ),
      signal,
    )
    toolbar.append(compact(download, '↓'), wrap, control)
    if (!fence?.diagram && (fence?.fold || source.split('\n').length > 80)) {
      wrapper.classList.add('md-fold')
      const expand = button(
        labels.expand,
        () => {
          const collapsed = wrapper.classList.toggle('md-fold')
          expand.textContent = collapsed ? labels.expand : labels.collapse
          expand.setAttribute('aria-expanded', String(!collapsed))
        },
        signal,
      )
      expand.setAttribute('aria-expanded', 'false')
      toolbar.insertBefore(expand, control)
    }
    if (fence?.lines) {
      pre.style.counterReset = `source-line ${Number(fence.lines) - 1}`
      pre.classList.add('md-numbered')
    }
    if (fence?.diagram)
      return { wrapper, toolbar, pre, dialog, control, wrap, source, format: fence.diagram, labels }
  }
  return undefined
}
