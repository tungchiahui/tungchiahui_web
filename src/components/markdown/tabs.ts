import type { Labels } from './controls'

export function installTabs(content: HTMLElement, labels: Labels, signal: AbortSignal) {
  const groups = new Map<string, Set<(title: string) => void>>()
  const prefix = crypto.getRandomValues(new Uint32Array(1))[0]
  for (const [index, root] of content.querySelectorAll<HTMLElement>('.md-tabs').entries()) {
    const panels = Array.from(root.querySelectorAll<HTMLElement>(':scope > .md-panel'))
    const group = root.dataset.group
    const peers = group ? (groups.get(group) ?? new Set<(title: string) => void>()) : undefined
    const bar = document.createElement('div')
    bar.className = 'md-tab-list'
    bar.setAttribute('role', 'tablist')
    bar.setAttribute('aria-label', labels.tabs)
    const tabs = panels.map((panel, i) => {
      const title = panel.querySelector<HTMLElement>(':scope > .md-panel-title')
      const tab = document.createElement('button')
      tab.type = 'button'
      tab.textContent = title?.textContent ?? ''
      if (title) title.hidden = true
      tab.setAttribute('role', 'tab')
      tab.id = `tab-${prefix}-${index}-${i}`
      panel.id = `${tab.id}-panel`
      tab.setAttribute('aria-controls', panel.id)
      panel.setAttribute('role', 'tabpanel')
      panel.setAttribute('aria-labelledby', tab.id)
      panel.tabIndex = 0
      bar.append(tab)
      const activate = () => {
        select(i)
        for (const peer of peers ?? []) peer(tab.textContent ?? '')
      }
      tab.addEventListener('click', activate, { signal })
      panel.addEventListener('reveal-heading', activate, { signal })
      tab.addEventListener(
        'keydown',
        (event) => {
          const next = (
            { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: tabs.length - 1 } as Record<
              string,
              number
            >
          )[event.key]
          if (typeof next !== 'number') return
          event.preventDefault()
          const target = tabs[(next + tabs.length) % tabs.length]
          target?.focus()
          target?.click()
        },
        { signal },
      )
      return tab
    })
    function select(selected: number) {
      tabs.forEach((tab, i) => {
        const active = i === selected
        tab.tabIndex = active ? 0 : -1
        tab.setAttribute('aria-selected', String(active))
        panels[i]?.toggleAttribute('hidden', !active)
      })
    }
    if (group && peers) {
      groups.set(group, peers)
      peers.add((title) => {
        const i = tabs.findIndex((tab) => tab.textContent === title)
        if (i >= 0) select(i)
      })
    }
    root.prepend(bar)
    select(0)
    signal.addEventListener(
      'abort',
      () => {
        bar.remove()
        for (const panel of panels) {
          for (const attr of ['id', 'role', 'aria-labelledby', 'tabindex', 'hidden'])
            panel.removeAttribute(attr)
          panel.querySelector(':scope > .md-panel-title')?.removeAttribute('hidden')
        }
      },
      { once: true },
    )
  }
}
