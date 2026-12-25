'use client'

import { usePathname } from 'next/navigation'
import { useEffect } from 'react'

const primaryOrigin = 'https://cdn.tungchiahui.cn'
const fallbackOrigin = 'https://global.cdn.tungchiahui.cn'
const scriptPath = '/libs/font-awesome/7.1.0/all.min.js'
const stylesheetPath = '/libs/font-awesome/7.1.0/fontawesome.min.css'
const retryDelays = [240, 480] as const

export function CdnFontAwesome() {
  const pathname = usePathname()
  useEffect(() => {
    if (!pathname || document.querySelector('script[data-site-font-awesome]')) return
    const icons = document.querySelectorAll('.site-footer-connect i')
    if (!icons.length) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        observer.disconnect()
        loadStylesheet()
        loadScript()
      },
      { rootMargin: '120px' },
    )
    for (const icon of icons) observer.observe(icon)
    return () => observer.disconnect()
  }, [pathname])

  return null
}

function loadStylesheet() {
  if (document.querySelector<HTMLLinkElement>('link[data-site-font-awesome]')) return
  const link = document.createElement('link')
  link.dataset.siteFontAwesome = 'true'
  link.rel = 'stylesheet'
  attachFallback(link, 'href', stylesheetPath)
  document.head.append(link)
}

function loadScript() {
  if (document.querySelector<HTMLScriptElement>('script[data-site-font-awesome]')) return
  const script = document.createElement('script')
  script.dataset.siteFontAwesome = 'true'
  script.async = true
  attachFallback(script, 'src', scriptPath)
  document.head.append(script)
}

function attachFallback(
  element: HTMLLinkElement | HTMLScriptElement,
  attribute: 'href' | 'src',
  path: string,
) {
  let attempt = 0
  const setUrl = (value: string) => element.setAttribute(attribute, value)
  element.addEventListener('error', () => {
    const delay = retryDelays[attempt]
    if (delay !== undefined) {
      attempt += 1
      window.setTimeout(
        () => setUrl(`${primaryOrigin}${path}?cdn_retry=${attempt}-${Date.now()}`),
        delay,
      )
      return
    }
    if (attempt++ === retryDelays.length) setUrl(`${fallbackOrigin}${path}`)
  })
  setUrl(`${primaryOrigin}${path}`)
}
