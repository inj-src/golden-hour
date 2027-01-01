import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Banknote, EyeOff, LockOpen, Pause, Play, Lock, Timer, User, X, type LucideIcon } from 'lucide-react'
import { bankName, FREEZE_STATUS, statusOf, taka, type Tone } from '../lib/format'
import type { BankId, CaseDetail, MapEdge, MapNode } from '../lib/types'
import { accountAt, buildTimeline, isSettled, travelled, usePlayback, type Timeline } from './mapTimeline'

const NODE = { width: 204, height: 78 }
const GAP = { min: 120, max: 300, y: 18 }
const LANE = { top: 42, bottom: 20 }
const MARGIN = 28
/** Every ribbon looks the same. Its label gives the amount. */
const RIBBON = { width: 14, spacing: 20 }
const LABEL = { width: 104, height: 24 }
/** Places along a ribbon to try for its label, best first. */
const LABEL_SPOTS = [0.5, 0.36, 0.64, 0.26, 0.74]

const COLORS = { route: '#e6eaef', neutral: '#b9c1cc', good: '#7cc39c', warn: '#e9bd70', bad: '#f08da2' }

/** The status line shown on an account at the moment the timeline is on. */
function describe(node: MapNode, { sentAll, settled, reached }: { sentAll: boolean; settled: boolean; reached: boolean }): { icon: LucideIcon; text: string; tone: Tone } {
  if (node.kind === 'victim') return { icon: User, text: 'Lost by victim', tone: 'neutral' }
  if (!reached) return { icon: LockOpen, text: 'Not reached yet', tone: 'neutral' }
  if (node.kind === 'cash_out') return { icon: Banknote, text: 'Cashed out', tone: 'bad' }
  if (isSettled(node) && settled) {
    return node.freeze_status === 'temporary'
      ? { icon: Timer, text: `${taka(node.frozen)} held`, tone: 'warn' }
      : { icon: Lock, text: `${taka(node.frozen)} frozen`, tone: 'good' }
  }
  if (node.kind === 'innocent') return { icon: User, text: 'Not involved', tone: 'neutral' }
  if (sentAll) return { icon: LockOpen, text: 'Sent it all on', tone: 'neutral' }
  // Another bank's freeze is for that bank to tell, so this must not say "Not frozen".
  if (node.unknown) return { icon: EyeOff, text: 'At another bank', tone: 'neutral' }
  return { icon: LockOpen, text: 'Not frozen', tone: 'neutral' }
}

/** How the whole card looks, so an account's state is clear without reading it. */
function lookOf(node: MapNode, { settled, reached }: { settled: boolean; reached: boolean }): string {
  if (!reached) return 'waiting'
  if (node.kind === 'cash_out') return 'gone'
  if (isSettled(node)) return settled ? (node.freeze_status === 'temporary' ? 'held' : 'frozen') : ''
  return ''
}

const settledColor = (node: MapNode) => (node.kind === 'cash_out' ? COLORS.bad : node.freeze_status === 'temporary' ? COLORS.warn : COLORS.good)

interface Placed extends MapNode { x: number; y: number }

/** One row per bank, one column per hop, so a move between banks is a move between rows. */
function layout(nodes: MapNode[], available: number) {
  const ordered = [...nodes].sort((a, b) => a.hop - b.hop)
  const hops = Math.max(...nodes.map((node) => node.hop)) + 1
  const spare = (available - MARGIN * 2 - hops * NODE.width) / Math.max(1, hops - 1)
  const gap = Math.min(GAP.max, Math.max(GAP.min, spare))
  const placed = new Map<string, Placed>()
  const lanes: { bank: BankId; y: number; height: number }[] = []
  let y = 0
  for (const bank of new Set(ordered.map((node) => node.bank_id))) {
    const filled = new Map<number, number>()
    for (const node of ordered.filter((item) => item.bank_id === bank)) {
      const row = filled.get(node.hop) ?? 0
      filled.set(node.hop, row + 1)
      placed.set(node.id, { ...node, x: MARGIN + node.hop * (NODE.width + gap), y: y + LANE.top + row * (NODE.height + GAP.y) })
    }
    const rows = Math.max(...filled.values())
    const height = LANE.top + rows * NODE.height + (rows - 1) * GAP.y + LANE.bottom
    lanes.push({ bank, y, height })
    y += height
  }
  return { placed, lanes, gap, height: y, width: MARGIN * 2 + hops * NODE.width + (hops - 1) * gap }
}

/** Ribbons that share a side of an account are spaced evenly so they don't overlap. */
function ribbons(edges: MapEdge[], placed: Map<string, Placed>, gap: number) {
  const offset = (edge: MapEdge, side: 'from' | 'to') => {
    const far = side === 'from' ? 'to' : 'from'
    const siblings = edges.filter((other) => other[side] === edge[side]).sort((a, b) => placed.get(a[far])!.y - placed.get(b[far])!.y)
    const spacing = Math.min(RIBBON.spacing, (NODE.height - RIBBON.width) / siblings.length)
    return (siblings.indexOf(edge) - (siblings.length - 1) / 2) * spacing
  }
  const used: { x: number; y: number }[] = []
  const isFree = (spot: { x: number; y: number }) => used.every((other) => Math.abs(other.x - spot.x) >= LABEL.width || Math.abs(other.y - spot.y) >= LABEL.height)
  return edges.map((edge) => {
    const from = placed.get(edge.from)!, to = placed.get(edge.to)!
    const x1 = from.x + NODE.width, y1 = from.y + NODE.height / 2 + offset(edge, 'from')
    const x2 = to.x, y2 = to.y + NODE.height / 2 + offset(edge, 'to')
    // Money sent back to an earlier account leaves and arrives on the usual sides, so it loops behind the cards.
    const forward = to.hop > from.hop
    const bend = forward ? (x2 - x1) / 2 : 30
    // Long jumps pass behind other accounts, so their label stays in the first gap.
    const spots = to.hop - from.hop === 1
      ? LABEL_SPOTS.map((p) => {
        const q = 1 - p
        const x = q ** 3 * x1 + 3 * q * p * (q * (x1 + bend) + p * (x2 - bend)) + p ** 3 * x2
        return { x: Math.min(x2 - LABEL.width / 2, Math.max(x1 + LABEL.width / 2, x)), y: y1 + (y2 - y1) * p * p * (3 - 2 * p) }
      })
      : [forward ? { x: x1 + gap / 2, y: y1 + (y2 - y1) * 0.12 } : { x: (x1 + x2) / 2, y: (y1 + y2) / 2 }]
    const label = spots.find(isFree) ?? spots[0]!
    used.push(label)
    return {
      edge, to, label,
      path: `M${x1},${y1} C${x1 + bend},${y1} ${x2 - bend},${y2} ${x2},${y2}`,
    }
  })
}

function useWidth(element: React.RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    if (!element.current) return
    setWidth(Math.floor(element.current.clientWidth))
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry!.contentRect.width)))
    observer.observe(element.current)
    return () => observer.disconnect()
  }, [element])
  return width
}

// Ribbons, amounts and the slider have no moving values here: `draw` in MoneyMap sets those on every frame.
const Lanes = memo(function Lanes({ lanes }: { lanes: ReturnType<typeof layout>['lanes'] }) {
  return <div>{lanes.map((lane) => <div key={lane.bank} className="lane" style={{ top: lane.y, height: lane.height }}><span>{bankName(lane.bank)}</span></div>)}</div>
})

const Routes = memo(function Routes({ lines }: { lines: ReturnType<typeof ribbons> }) {
  return <>{lines.map(({ edge, path }) => <path key={edge.id} d={path} stroke={COLORS.route} strokeWidth={RIBBON.width} />)}</>
})

const Ribbon = memo(function Ribbon({ id, path, to }: { id: string; path: string; to: MapNode }) {
  const line = { 'data-id': id, d: path, pathLength: 1, strokeWidth: RIBBON.width, strokeDasharray: '1 1' }
  return <><path {...line} className="moving" stroke={COLORS.neutral} /><path {...line} className="settled" stroke={settledColor(to)} /></>
})

const Label = memo(function Label({ edge, x, y }: { edge: MapEdge; x: number; y: number }) {
  return <div className="edge-label" data-id={edge.id} style={{ left: x, top: y }}>{taka(edge.amount)} <span>{edge.city_time}</span></div>
})

const Account = memo(function Account({ node, sentAll, settled, reached, onOpen }: {
  node: Placed; sentAll: boolean; settled: boolean; reached: boolean; onOpen: (id: string, card: DOMRect) => void
}) {
  const state = describe(node, { sentAll, settled, reached })
  return (
    <button aria-haspopup="dialog" onClick={(event) => onOpen(node.id, event.currentTarget.getBoundingClientRect())} className={`node ${lookOf(node, { settled, reached })}`} style={{ left: node.x, top: node.y, width: NODE.width, height: NODE.height }}>
      <span className="top"><code>{node.account_id}</code></span>
      <span className="amount" data-id={node.id} />
      <span className={`state ${state.tone}`}><state.icon size={13} aria-hidden />{state.text}</span>
    </button>
  )
})

const Marks = memo(function Marks({ moments, length }: { moments: Timeline['moments']; length: number }) {
  return <div className="marks" aria-hidden>{moments.map((moment) => <i key={moment.key} className={moment.tone} style={{ left: `${(moment.start / length) * 100}%` }} />)}</div>
})

const PlayButton = memo(function PlayButton({ playing, onClick }: { playing: boolean; onClick: () => void }) {
  return <button className="button" onClick={onClick} aria-label={playing ? 'Pause' : 'Play'}>{playing ? <Pause size={15} aria-hidden /> : <Play size={15} aria-hidden />}</button>
})

/** The parts of the map that change in steps, such as "Not frozen" turning into "Frozen". */
function statusAt(nodes: MapNode[], moments: Timeline['moments'], position: number) {
  const flags = nodes.map((node) => {
    const now = accountAt(node, moments, position)
    return { sentAll: node.received > 0 && now.sent >= node.received, settled: now.settled > 0, reached: now.reached }
  })
  return { flags, caption: moments.filter((moment) => moment.start <= position).at(-1)?.text ?? 'Before the theft' }
}

/** Finds the elements that `draw` moves. */
function findParts(root: HTMLElement) {
  const byId = <T extends Element>(selector: string) => new Map([...root.querySelectorAll<T>(selector)].map((element) => [element.getAttribute('data-id')!, element]))
  return {
    moving: byId<SVGPathElement>('path.moving'), settled: byId<SVGPathElement>('path.settled'), labels: byId<HTMLElement>('.edge-label'), amounts: byId<HTMLElement>('.amount'),
    slider: root.querySelector<HTMLInputElement>('.scrubber input'), fill: root.querySelector<HTMLElement>('.scrubber .fill'), clock: root.querySelector<HTMLElement>('.map-controls strong'),
  }
}

export function MoneyMap({ detail }: { detail: CaseDetail }) {
  const { nodes, edges } = detail.map
  const [open, setOpen] = useState<{ id: string; card: DOMRect } | null>(null)
  const openAccount = useCallback((id: string, card: DOMRect) => setOpen({ id, card }), [])
  const openNode = nodes.find((node) => node.id === open?.id)
  const frame = useRef<HTMLDivElement>(null)
  const available = useWidth(frame)
  const timeline = useMemo(() => buildTimeline(detail), [detail])
  const { placed, lanes, width, height, lines } = useMemo(() => {
    const placing = layout(nodes, available)
    const known = edges.filter((edge) => edge.from !== edge.to && placing.placed.has(edge.from) && placing.placed.has(edge.to))
    return { ...placing, lines: ribbons(known, placing.placed, placing.gap) }
  }, [nodes, edges, available])

  const root = useRef<HTMLDivElement>(null)
  const parts = useRef<ReturnType<typeof findParts> | null>(null)
  const [status, setStatus] = useState(() => statusAt(nodes, timeline.moments, timeline.length))
  // React may have added or removed elements, so look them up again after each render.
  useLayoutEffect(() => { parts.current = findParts(root.current!) })

  const draw = useCallback((shown: number, thumb: number) => {
    const { moving, settled, labels, amounts, slider, fill, clock } = parts.current!
    const now = new Map(nodes.map((node) => [node.id, accountAt(node, timeline.moments, shown)]))
    for (const node of nodes) setText(amounts.get(node.id), taka(now.get(node.id)!.received))
    for (const moment of timeline.moments) {
      const { edge } = moment
      if (!edge || !moving.has(edge.id)) continue
      const done = travelled(moment, shown)
      const share = nodes.find((node) => node.id === edge.to)!.kind === 'cash_out' ? 1 : now.get(edge.to)!.settled
      for (const [path, opacity] of [[moving.get(edge.id)!, share < 1 ? 1 : 0], [settled.get(edge.id)!, share]] as const) {
        path.setAttribute('stroke-dashoffset', String(1 - done))
        path.setAttribute('opacity', String(done > 0 ? opacity : 0))
      }
      labels.get(edge.id)!.style.opacity = String(Math.min(1, done * 3))
    }
    if (slider) slider.value = String(thumb)
    if (fill) fill.style.transform = `scaleX(${thumb / timeline.length})`
    setText(clock, timeline.clock(shown))
    setStatus((old) => { const next = statusAt(nodes, timeline.moments, shown); return JSON.stringify(old) === JSON.stringify(next) ? old : next })
  }, [nodes, timeline])
  const playback = usePlayback(timeline.length, draw)

  return (
    <div className="map" ref={root}>
      <div className="map-scroll" ref={frame} tabIndex={0} role="group" aria-label="Money map. Open an account for details.">
        {available > 0 && <div className="map-canvas" style={{ minWidth: width, height }}>
          <Lanes lanes={lanes} />
          <svg width={width} height={height} aria-hidden>
            <Routes lines={lines} />
            {lines.map(({ edge, path, to }) => <Ribbon key={edge.id} id={edge.id} path={path} to={to} />)}
          </svg>
          {lines.map(({ edge, label }) => <Label key={edge.id} edge={edge} x={label.x} y={label.y} />)}
          {nodes.map((node, index) => <Account key={node.id} node={placed.get(node.id)!} {...(status.flags[index] ?? { sentAll: false, settled: false, reached: true })} onOpen={openAccount} />)}
        </div>}
      </div>
      {timeline.moments.length > 0 && <Controls timeline={timeline} playback={playback} caption={status.caption} />}
      {open && openNode && <AccountPopup card={open.card} node={openNode} detail={detail} onClose={() => setOpen(null)} />}
      <footer>
        <span className="key good">All or part frozen</span><span className="key warn">Temporary hold</span><span className="key bad">Cashed out</span><span className="key">Moved on or not frozen</span>
      </footer>
    </div>
  )
}

/** Writes text only when it changed, which saves the browser work. */
function setText(element: HTMLElement | null | undefined, text: string) { if (element && element.textContent !== text) element.textContent = text }

function Controls({ timeline, playback, caption }: { timeline: Timeline; playback: ReturnType<typeof usePlayback>; caption: string }) {
  const { playing, atLatest, toggle, seek } = playback
  const { moments, length } = timeline
  const text = atLatest && !playing ? 'Drag to see how the money moved' : caption
  // Arrow keys step from one event to the next.
  const step = (event: React.KeyboardEvent<HTMLInputElement>) => {
    const direction = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[event.key]
    if (!direction) return
    event.preventDefault()
    const thumb = Number(event.currentTarget.value)
    const stops = [0, ...moments.slice(1).map((moment) => moment.start - 0.01), length]
    seek((direction > 0 ? stops.find((stop) => stop > thumb + 0.02) : stops.findLast((stop) => stop < thumb - 0.02)) ?? thumb)
  }
  return (
    <div className="map-controls">
      <PlayButton playing={playing} onClick={toggle} />
      <div className="scrubber">
        <div className="fill" />
        <Marks moments={moments} length={length} />
        <input type="range" min={0} max={length} step="any" defaultValue={length} aria-label="Time in the case" aria-valuetext={text} onKeyDown={step} onChange={(event) => seek(Number(event.target.value))} />
      </div>
      <p><strong className="num" /> {text}</p>
    </div>
  )
}

/** The pop-up rests in the centre of the screen. This makes its opening animation start at the clicked card. */
function startFrom(popup: HTMLElement, card: DOMRect) {
  const x = card.left + card.width / 2 - document.documentElement.clientWidth / 2
  const y = card.top + card.height / 2 - window.innerHeight / 2
  popup.style.setProperty('--from', `translate(${x}px, ${y}px) scale(${card.width / popup.offsetWidth})`)
}

function AccountPopup({ card, node, detail, onClose }: { card: DOMRect; node: MapNode; detail: CaseDetail; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const popup = dialog.current!
    if (!popup.open) popup.showModal()
    startFrom(popup, card)
  }, [card])
  const close = () => {
    const popup = dialog.current!
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) popup.close()
    else popup.classList.add('closing')
  }
  const nameOf = (id: string) => detail.map.nodes.find((item) => item.id === id)
  const transfers = [
    { label: 'Money in', edges: detail.map.edges.filter((edge) => edge.to === node.id), side: 'from' as const },
    { label: 'Money out', edges: detail.map.edges.filter((edge) => edge.from === node.id), side: 'to' as const },
  ].filter((row) => row.edges.length > 0)
  const freezes = detail.freezes.filter((freeze) => freeze.account_id === node.account_id)
  const sent = detail.map.edges.reduce((sum, edge) => sum + (edge.from === node.id ? edge.amount : 0), 0)
  const latest = { sentAll: node.received > 0 && sent >= node.received, settled: isSettled(node), reached: true }
  const state = describe(node, latest)
  return (
    // A click on the dialog itself is a click on the area around the panel.
    <dialog ref={dialog} className="popup" aria-labelledby="popup-title" onClose={onClose}
      onCancel={(event) => { event.preventDefault(); close() }} onClick={(event) => { if (event.target === event.currentTarget) close() }}
      onAnimationEnd={(event) => { if (event.animationName === 'popup-out') event.currentTarget.close() }}>
      <div className="popup-panel">
        <header>
          <div><h3 id="popup-title">{node.masked || node.kind === 'cash_out' ? node.account_id : <code>{node.account_id}</code>}</h3><p className="muted">{bankName(node.bank_id)}</p></div>
          <button className="popup-close" aria-label="Close" onClick={close}><X size={18} aria-hidden /></button>
        </header>
        <p className="popup-amount"><strong className="num">{taka(node.received)}</strong> {node.kind === 'victim' ? 'lost' : node.kind === 'cash_out' ? 'cashed out' : 'received'}</p>
        <p className={`popup-state ${lookOf(node, latest)}`}><state.icon size={15} aria-hidden />{state.text}</p>
        {node.note && <p>{node.note}</p>}
        <dl className="pairs">
          {transfers.map(({ label, edges, side }) => <div key={label}><dt>{label}</dt>{edges.map((edge) => {
            const other = nameOf(edge[side])
            return <dd key={edge.id}><strong className="num">{taka(edge.amount)}</strong> {other?.kind === 'cash_out' ? 'cashed out' : `${side} ${other ? bankName(other.bank_id) : 'another account'}`} at <span className="num">{edge.city_time}</span> {edge.ref && <code className="muted">{edge.ref}</code>}</dd>
          })}</div>)}
          {freezes.map((freeze) => (
            <div key={freeze.id}><dt>Freeze</dt><dd>
              <strong className="num">{taka(freeze.amount)}</strong>, {statusOf(FREEZE_STATUS, freeze.status).label.toLowerCase()}. Placed at <span className="num">{freeze.city_time}</span>
              {freeze.until && <div>Ends at <span className="num">{freeze.until}</span> unless the bank confirms it</div>}
              <div>Bank rule <code>{freeze.document_id}</code></div>
            </dd></div>
          ))}
        </dl>
        {node.masked && <p className="muted">The number is hidden because this is another bank’s customer.</p>}
      </div>
    </dialog>
  )
}
