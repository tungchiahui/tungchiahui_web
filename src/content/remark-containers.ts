import type { Extension as FromMarkdown } from 'mdast-util-from-markdown'
import type { Extension, State, Tokenizer } from 'micromark-util-types'
import type { Processor } from 'unified'

declare module 'micromark-util-types' {
  interface TokenTypeMap {
    documentMarker: 'documentMarker'
  }
}

// A single flow token, so fences, inline code and math never get re-parsed.
// Keep ordinary text leaves and offsets for OpenCC and semantic translation.
const marker =
  /^(?::::(?:tabs(?: group=[a-zA-Z0-9_-]{1,48})?|details(?:-open)? .{1,160})?|== .{1,120})$/u
const tokenize: Tokenizer = (effects, ok, nok) => {
  let line = ''
  const inside: State = (code) => {
    if (code === null || code <= -3) {
      if (!marker.test(line.trimEnd())) return nok(code)
      effects.exit('documentMarker')
      return ok(code)
    }
    if (code < 0 || line.length > 200) return nok(code)
    line += String.fromCharCode(code)
    effects.consume(code)
    return inside
  }
  return (code) => {
    effects.enter('documentMarker')
    return inside(code)
  }
}
const syntax: Extension = { flow: { 58: { tokenize }, 61: { tokenize } } }
const ast: FromMarkdown = {
  enter: {
    documentMarker(token) {
      this.enter({ type: 'paragraph', data: { hName: 'md-marker' }, children: [] }, token)
      this.enter({ type: 'text', value: this.sliceSerialize(token) }, token)
    },
  },
  exit: {
    documentMarker(token) {
      this.exit(token)
      this.exit(token)
    },
  },
}
export default function remarkContainers(this: Processor) {
  const data = this.data()
  data.micromarkExtensions ??= []
  data.micromarkExtensions.push(syntax)
  data.fromMarkdownExtensions ??= []
  data.fromMarkdownExtensions.push(ast)
}
