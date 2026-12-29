import DOMPurify from 'dompurify'
import { save } from './controls'

const svgNS = 'http://www.w3.org/2000/svg'
const allowed =
  'svg g defs symbol use path rect circle ellipse line polyline polygon text tspan title desc marker clipPath linearGradient radialGradient stop pattern mask style'
    .toLowerCase()
    .split(' ')

function unsafe(value: string) {
  const external = value.replace(/url\(\s*["']?#[\w:.-]+["']?\s*\)/gi, '')
  return /url\s*\(|@|\\|\/\*|(?:javascript|data|file|https?):|(?:expression|image|image-set|src|element)\s*\(/i.test(
    external,
  )
}

// Treat even local renderer output as untrusted. Never insert a string into HTML.
// Non-Vega drawings live inside isolated SVG images, including WaveDrom's skin CSS.
export function safeDrawing(raw: string, format: string, dark: boolean) {
  const start = raw.indexOf('<svg')
  if (start < 0 || raw.length > 2_000_000 || /<!ENTITY/i.test(raw)) throw new Error('invalid_svg')
  const parsed = new DOMParser().parseFromString(raw.slice(start), 'image/svg+xml')
  const root = parsed.documentElement
  if (!(root instanceof SVGSVGElement) || root.querySelectorAll('*').length > 16000)
    throw new Error('invalid_svg')
  DOMPurify.sanitize(root, {
    IN_PLACE: true,
    ALLOWED_TAGS: allowed,
    ADD_TAGS: ['use'],
    ADD_ATTR: ['xmlns:xlink'],
    ALLOW_DATA_ATTR: false,
  })
  for (const node of [root, ...root.querySelectorAll('*')]) {
    if (node.namespaceURI !== svgNS || !allowed.includes(node.localName.toLowerCase()))
      throw new Error('invalid_svg')
    if (node.localName === 'style' && (format !== 'wavedrom' || unsafe(node.textContent ?? '')))
      node.remove()
    for (const attr of Array.from(node.attributes)) {
      if (attr.name === 'xmlns' || attr.name === 'xmlns:xlink') continue
      if (attr.localName === 'href') {
        if (node.localName !== 'use' || !/^#[\w:.-]+$/.test(attr.value))
          node.removeAttributeNode(attr)
      } else if (
        /^on/i.test(attr.name) ||
        attr.namespaceURI ||
        unsafe(attr.value) ||
        attr.name === 'tabindex' ||
        (format === 'vega' && attr.name === 'style')
      ) {
        node.removeAttributeNode(attr)
      }
    }
    if (
      format === 'vega' &&
      node.getAttribute('role') === 'graphics-symbol' &&
      node.getAttribute('aria-label')
    ) {
      const title = document.createElementNS(svgNS, 'title')
      title.textContent = node.getAttribute('aria-label')
      node.prepend(title)
    }
  }
  const { width, height } = root.viewBox.baseVal
  if (!(width > 0 && height > 0 && width <= 20000 && height <= 20000 && width * height <= 40000000))
    throw new Error('diagram_bounds')
  root.setAttribute('width', String(width))
  root.setAttribute('height', String(height))
  root.style.maxWidth = 'none'
  root.style.backgroundColor = dark ? '#101828' : '#ffffff'
  if (dark && format === 'wavedrom') {
    const ink = document.createElementNS(svgNS, 'g')
    ink.style.filter = 'invert(1) hue-rotate(180deg)'
    ink.append(...root.childNodes)
    root.append(ink)
  }
  const xml = new XMLSerializer().serializeToString(root)
  const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`
  return { root, width, height, xml, url }
}

export async function png(drawing: ReturnType<typeof safeDrawing>, name: string) {
  const { url, width, height } = drawing
  const image = new Image()
  image.src = url
  await image.decode()
  const canvas = document.createElement('canvas')
  const scale = Math.min(3, 8192 / width, 8192 / height, Math.sqrt(16000000 / (width * height)))
  canvas.width = Math.ceil(width * scale)
  canvas.height = Math.ceil(height * scale)
  const context = canvas.getContext('2d')
  if (!context) throw new Error('no_canvas')
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve))
  canvas.width = canvas.height = 0
  if (!blob) throw new Error('no_png')
  save(blob, `${name}.png`)
}
