'use client'

import { Menu } from '@base-ui/react/menu'
import {
  Check,
  ChevronDown,
  ChevronUp,
  CodeXml,
  Copy,
  Download,
  Ellipsis,
  FileCode2,
  Hash,
  Image as ImageIcon,
  type LucideIcon,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  RotateCcw,
  WrapText,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { type Block, type ChartActions, copyReaderText, installCode, type Labels } from './controls'
import { installLines, type LineRange, rangeText } from './lines'

type ReaderLabels = { extensions?: Labels; copyCode: string; codeCopied: string }
const wrapKey = 'reader.code.wrap'
function preference() {
  try {
    return localStorage.getItem(wrapKey) === '1'
  } catch {
    return false
  }
}

function IconButton({
  label,
  icon: Icon,
  action,
  pressed,
  extra = '',
  disabled = false,
}: {
  label: string
  icon: LucideIcon
  action: () => void
  pressed?: boolean
  extra?: string
  disabled?: boolean
}) {
  return (
    <button
      className={`md-control ${extra}`}
      type="button"
      aria-label={label}
      data-tip={label}
      aria-pressed={pressed}
      onClick={action}
      disabled={disabled}
    >
      <Icon aria-hidden size={16} />
    </button>
  )
}

type Option = { label: string; icon: LucideIcon; action: () => void; checked?: boolean }
function Options({
  label,
  container,
  options,
  chart,
}: {
  label: string
  container: HTMLElement
  options: Option[]
  chart: boolean
}) {
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger
        className={chart ? 'md-control md-download' : 'md-control md-small'}
        aria-label={label}
        data-tip={label}
      >
        {chart ? (
          <>
            <Download size={16} aria-hidden />
            <ChevronDown size={12} aria-hidden />
          </>
        ) : (
          <Ellipsis size={18} aria-hidden />
        )}
      </Menu.Trigger>
      <Menu.Portal container={container}>
        <Menu.Positioner className="md-popover" align="end" sideOffset={5}>
          <Menu.Popup className="md-options">
            {options.map(({ label, icon: Icon, action, checked }) => {
              const content = (
                <>
                  <Icon aria-hidden size={16} />
                  {label}
                  {checked ? <Check size={16} aria-hidden /> : null}
                </>
              )
              return checked === undefined ? (
                <Menu.Item key={label} onClick={action}>
                  {content}
                </Menu.Item>
              ) : (
                <Menu.CheckboxItem key={label} checked={checked} onCheckedChange={action}>
                  {content}
                </Menu.CheckboxItem>
              )
            })}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}

function CodeTitle({ block }: { block: Block }) {
  const { language, title } = block
  const dot = title?.lastIndexOf('.') ?? -1
  const split = title && dot > 0 && title.length - dot < 12 ? dot : title?.length
  return (
    <div className="md-name" title={title || language}>
      {title ? (
        <>
          <FileCode2 aria-hidden size={15} />
          <span className="md-filename">
            <span>{title.slice(0, split)}</span>
            {title.slice(split)}
          </span>
        </>
      ) : null}
      <span className="code-language" data-code-language={language}>
        {language}
      </span>
    </div>
  )
}

function Toolbar({
  block,
  labels,
  wrap,
  toggleWrap,
}: {
  block: Block
  labels: ReaderLabels
  wrap: boolean
  toggleWrap: () => void
}) {
  const t = labels.extensions
  const { wrapper, dialog, lines, toolbar, footer, overlay } = block
  const [chart, setChart] = useState<ChartActions>()
  const [full, setFull] = useState(false)
  const [size, setSize] = useState(14)
  const [numbers, setNumbers] = useState(Boolean(block.start))
  const [range, setRange] = useState<LineRange>()
  const [fold, setFold] = useState(block.folded)
  const [feedback, setFeedback] = useState<'success' | 'failed'>()
  const timer = useRef(0)
  const sequence = useRef(0)
  const drawing = chart && !chart.original
  const copy = useCallback(
    async (text: string) => {
      const id = ++sequence.current
      const ok = await copyReaderText(text, wrapper)
      if (!wrapper.isConnected || id !== sequence.current) return
      window.clearTimeout(timer.current)
      setFeedback(ok ? 'success' : 'failed')
      timer.current = window.setTimeout(() => setFeedback(undefined), 1500)
    },
    [wrapper],
  )
  useLayoutEffect(() => {
    block.notify = setChart
    if (t) dialog.setAttribute('aria-label', t.full)
    const opened = () => setFull(true)
    const closed = () => setFull(false)
    wrapper.addEventListener('md-fullscreen', opened)
    dialog.addEventListener('close', closed)
    return () => {
      block.notify = () => {}
      wrapper.removeEventListener('md-fullscreen', opened)
      dialog.removeEventListener('close', closed)
      window.clearTimeout(timer.current)
      sequence.current++
    }
  }, [block, dialog, t, wrapper])
  useLayoutEffect(() => {
    wrapper.classList.toggle('md-wrap', wrap)
    wrapper.classList.toggle('md-fold', fold && !full)
    wrapper.classList.toggle('md-drawing', Boolean(drawing))
    if (full) wrapper.style.setProperty('--md-font', `${size}px`)
    else wrapper.style.removeProperty('--md-font')
  }, [drawing, fold, full, size, wrap, wrapper])
  const canNumber = lines.length <= 10000
  useLayoutEffect(() => {
    setRange(undefined)
    if (numbers && t && canNumber && !drawing) return installLines(block, t, setRange, copy)
  }, [numbers, block, t, canNumber, drawing, copy])
  const toggleNumbers = () => setNumbers((v) => !v)
  const options: Option[] = []
  if (t) {
    if (chart)
      options.push(
        { label: t.svg, action: chart.svg, icon: ImageIcon },
        { label: t.png, action: chart.png, icon: ImageIcon },
      )
    options.push({ label: t.download, action: block.download, icon: Download })
    if (!drawing) {
      options.push({ label: t.wrap, action: toggleWrap, icon: WrapText, checked: wrap })
      if (canNumber)
        options.push({ label: t.numbers, action: toggleNumbers, icon: Hash, checked: numbers })
      if (full)
        options.push(
          { label: t.smaller, icon: Minus, action: () => setSize((s) => Math.max(10, s - 1)) },
          { label: t.fontReset, icon: RotateCcw, action: () => setSize(14) },
          { label: t.larger, icon: Plus, action: () => setSize((s) => Math.min(26, s + 1)) },
        )
    }
  }
  const CopyIcon = feedback === 'success' ? Check : feedback === 'failed' ? X : Copy
  const copied =
    feedback === 'success' ? labels.codeCopied : feedback === 'failed' ? t?.failedShort : undefined
  const selected = range && [Math.min(...range), Math.max(...range)]
  const selection = selected?.map((n) => n + Number(block.start ?? 1))
  const openLabel = t?.expandAll.replace('{count}', String(lines.length))
  return (
    <>
      {createPortal(
        <>
          <CodeTitle block={block} />
          {t && range && selection ? (
            <button
              className="md-selection"
              type="button"
              onClick={() => void copy(rangeText(lines, range))}
              aria-label={t.copyLines}
              title={t.copyLines}
            >
              <Copy size={14} aria-hidden />
              {selection[0] === selection[1] ? selection[0] : selection.join('–')}
            </button>
          ) : null}
          {t && chart ? (
            <div className="md-switch">
              <button
                type="button"
                aria-label={t.preview}
                aria-pressed={!chart.original}
                className={chart.original ? '' : 'md-active'}
                onClick={() => chart.showSource(false)}
              >
                <ImageIcon size={16} />
                <span>{t.chart}</span>
              </button>
              <button
                type="button"
                aria-label={t.original}
                aria-pressed={chart.original}
                className={chart.original ? 'md-active' : ''}
                onClick={() => chart.showSource(true)}
              >
                <CodeXml size={16} />
                <span>{t.source}</span>
              </button>
            </div>
          ) : null}
          {t && !drawing ? (
            <div className="md-wide">
              {full ? (
                <div className="md-font">
                  <IconButton
                    label={t.smaller}
                    icon={Minus}
                    action={() => setSize(size - 1)}
                    disabled={size <= 10}
                  />
                  <button
                    type="button"
                    aria-label={t.fontReset}
                    data-tip={t.fontReset}
                    onClick={() => setSize(14)}
                  >
                    {size}px
                  </button>
                  <IconButton
                    label={t.larger}
                    icon={Plus}
                    action={() => setSize(size + 1)}
                    disabled={size >= 26}
                  />
                </div>
              ) : null}
              {canNumber ? (
                <IconButton
                  label={t.numbers}
                  icon={Hash}
                  action={toggleNumbers}
                  pressed={numbers}
                />
              ) : null}
              <IconButton label={t.wrap} icon={WrapText} pressed={wrap} action={toggleWrap} />
              {!chart ? (
                <IconButton label={t.download} icon={Download} action={block.download} />
              ) : null}
            </div>
          ) : null}
          {t ? (
            <>
              <Options
                options={options}
                container={full ? dialog : document.body}
                chart={!!chart}
                label={chart ? t.export : t.more}
              />
              <IconButton
                label={full ? t.exit : t.full}
                icon={full ? Minimize2 : Maximize2}
                action={block.fullscreen}
                extra="md-full"
              />
            </>
          ) : null}
          <span className="md-divider" />
          <button
            type="button"
            className="code-copy-button"
            data-status={feedback}
            aria-live="polite"
            title={feedback === 'failed' ? t?.copyFailed : undefined}
            onClick={() => void copy(block.source)}
          >
            <CopyIcon size={16} aria-hidden />
            {copied ?? labels.copyCode}
          </button>
        </>,
        toolbar,
      )}
      {block.folded && t && !full
        ? createPortal(
            <button
              type="button"
              aria-expanded={!fold}
              onClick={() => {
                if (!fold && toolbar.getBoundingClientRect().top < 0)
                  wrapper.scrollIntoView({ block: 'start' })
                setFold(!fold)
              }}
            >
              {fold ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
              {fold ? openLabel : t.collapse}
            </button>,
            footer,
          )
        : null}
      {t && chart && drawing
        ? createPortal(
            <>
              <IconButton
                label={t.zoomOut}
                icon={Minus}
                action={() => chart.zoom(chart.scale / 1.25)}
                disabled={chart.scale <= 0.25}
              />
              <output>{Math.round(chart.scale * 100)}%</output>
              <IconButton
                label={t.zoomIn}
                icon={Plus}
                action={() => chart.zoom(chart.scale * 1.25)}
                disabled={chart.scale >= 8}
              />
              <IconButton label={t.reset} icon={RotateCcw} action={chart.reset} />
            </>,
            overlay,
          )
        : null}
    </>
  )
}

function Toolbars({
  blocks,
  labels,
  signal,
}: {
  blocks: Block[]
  labels: ReaderLabels
  signal: AbortSignal
}) {
  const [wrap, setWrap] = useState(preference)
  useEffect(() => {
    const t = labels.extensions
    const diagrams = blocks.filter((b) => b.format)
    if (!t || !diagrams.length) return
    let cancelled = false
    void import('./diagrams')
      .then(({ installDiagrams }) => {
        if (!cancelled && !signal.aborted) installDiagrams(diagrams, t, signal)
      })
      .catch(() => {
        if (!cancelled && !signal.aborted)
          for (const block of diagrams) block.wrapper.append(t.failed)
      })
    return () => {
      cancelled = true
    }
  }, [blocks, labels, signal])
  function toggleWrap() {
    setWrap(!wrap)
    try {
      localStorage.setItem(wrapKey, wrap ? '0' : '1')
    } catch {
      /* Reading also works without storage. */
    }
  }
  return blocks.map((block) => (
    <Toolbar key={block.id} block={block} labels={labels} wrap={wrap} toggleWrap={toggleWrap} />
  ))
}

export function mountToolbars(codes: HTMLPreElement[], labels: ReaderLabels, signal: AbortSignal) {
  const blocks = codes.map((pre) => installCode(pre, signal))
  return <Toolbars blocks={blocks} labels={labels} signal={signal} />
}
