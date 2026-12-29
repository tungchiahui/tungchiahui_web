declare module 'wavedrom-render-any' {
  export default function renderAny(index: number, source: unknown, skin: unknown): unknown
}
declare module 'wavedrom-stringify' {
  export default function stringify(tree: unknown): string
}
declare module 'wavedrom/skins/default.js' {
  const skin: unknown
  export default skin
}
