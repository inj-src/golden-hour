// The money map's timeline: what happened when, and the position the map is showing.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { bankName, cityTime, taka, type Tone } from '../lib/format'
import type { CaseDetail, MapEdge, MapNode } from '../lib/types'

/** Seconds of playback for money to travel between two accounts. */
const TRAVEL = 0.75
const LOCK = 0.3
const GAP = { first: 0.2, min: 0.25, max: 0.7, perMs: 0.15 / 9000 }

export interface Moment { key: string; start: number; ms: number; tone: Tone; text: string; edge: MapEdge | null; node: MapNode | null }
export interface Timeline { moments: Moment[]; length: number; clock: (position: number) => string }

const clamp = (value: number) => Math.max(0, Math.min(1, value))
/** Starts and stops gently. */
const ease = (value: number) => { const p = clamp(value); return p * p * (3 - 2 * p) }

export const isSettled = (node: MapNode) => node.frozen > 0

export function buildTimeline({ map, messages }: Pick<CaseDetail, 'map' | 'messages'>): Timeline {
  const nodes = new Map(map.nodes.map((node) => [node.id, node]))
  const events: Omit<Moment, 'start'>[] = []
  for (const edge of map.edges) {
    const from = nodes.get(edge.from), to = nodes.get(edge.to)
    if (!from || !to) continue
    const cash = to.kind === 'cash_out'
    events.push({
      key: edge.id, ms: Date.parse(edge.at), tone: cash ? 'bad' : 'neutral', edge, node: null,
      text: cash ? `${taka(edge.amount)} is cashed out from ${bankName(from.bank_id)}` : `${taka(edge.amount)} moves from ${bankName(from.bank_id)} to ${bankName(to.bank_id)}`,
    })
  }
  const last = Math.max(0, ...events.map((event) => event.ms).filter(Number.isFinite))
  for (const node of map.nodes.filter(isSettled)) {
    const hold = node.freeze_status === 'temporary'
    events.push({
      key: `freeze-${node.id}`, ms: node.frozen_at ? Date.parse(node.frozen_at) : last, tone: hold ? 'warn' : 'good', edge: null, node,
      text: `${bankName(node.bank_id)} ${hold ? 'holds' : 'freezes'} ${taka(node.frozen)}`,
    })
  }
  for (const message of messages) events.push({ key: message.id, ms: Date.parse(message.at), tone: 'info', edge: null, node: null, text: `A ${bankName(message.bank_id)} customer writes to the bank` })
  // A missing time must not break the rest, so that event goes last.
  for (const event of events) if (!Number.isFinite(event.ms)) event.ms = last
  events.sort((a, b) => a.ms - b.ms)

  const arrivals = new Map<string, number>()
  const moments: Moment[] = []
  for (const event of events) {
    const previous = moments.at(-1)
    const gap = previous ? Math.max(GAP.min, Math.min(GAP.max, (event.ms - previous.ms) * GAP.perMs)) : GAP.first
    // Money can't leave an account, or be frozen in it, before it has arrived there.
    const start = Math.max((previous?.start ?? 0) + gap, arrivals.get(event.edge?.from ?? event.node?.id ?? '') ?? 0)
    if (event.edge) arrivals.set(event.edge.to, Math.max(arrivals.get(event.edge.to) ?? 0, start + TRAVEL))
    moments.push({ ...event, start })
  }
  const length = Math.max(0, ...moments.map((moment) => moment.start + (moment.edge ? TRAVEL : LOCK))) + 0.2

  // Every time here is the city's clock, so a position between two events is a time between theirs.
  const points = moments.map((moment) => ({ at: moment.start, value: moment.ms }))
  const clock = (position: number) => (points.length ? cityTime(new Date(interpolate(points, position)).toISOString()) : '')
  return { moments, length, clock }
}

function interpolate(points: { at: number; value: number }[], at: number): number {
  const next = points.findIndex((point) => point.at > at)
  if (next === 0) return points[0]!.value
  if (next < 0) return points.at(-1)!.value
  const a = points[next - 1]!, b = points[next]!
  return a.value + ((at - a.at) / (b.at - a.at)) * (b.value - a.value)
}

/** How far a transfer has travelled, from 0 to 1. */
export const travelled = (moment: Moment, position: number) => ease((position - moment.start) / TRAVEL)

/** What one account looks like at a position. `settled` runs from 0 to 1 as its money is frozen or cashed out. */
export function accountAt(node: MapNode, moments: Moment[], position: number) {
  let incoming = 0, arrived = 0, sent = 0, settled = 0
  for (const moment of moments) {
    if (moment.node?.id === node.id) settled = ease((position - moment.start) / LOCK)
    if (moment.edge?.to === node.id) { incoming += moment.edge.amount; arrived += moment.edge.amount * clamp((travelled(moment, position) - 0.8) / 0.2) }
    if (moment.edge?.from === node.id && travelled(moment, position) > 0) sent += moment.edge.amount
  }
  return { received: incoming ? arrived * (node.received / incoming) : node.received, sent, settled, reached: !incoming || arrived > 0 }
}

/** Seconds the map takes to catch up with the slider. It hides the small jumps of a mouse or finger. */
const FOLLOW = 0.05
const CLOSE = 0.004

/**
 * Opens on the latest state and moves only when someone drags or presses play.
 * Every frame goes straight to `draw`. React renders only when playing starts, stops or reaches the end.
 */
export function usePlayback(length: number, draw: (shown: number, thumb: number) => void) {
  // A null target means "the latest", so new transfers in a live case show up by themselves.
  const state = useRef<{ target: number | null; shown: number; playing: boolean }>({ target: null, shown: length, playing: false })
  const [view, setView] = useState({ playing: false, atLatest: true })
  const frame = useRef(0)
  const latest = useRef({ length, draw })

  const publish = useCallback(() => {
    const playing = state.current.playing, atLatest = state.current.target === null
    setView((old) => (old.playing === playing && old.atLatest === atLatest ? old : { playing, atLatest }))
  }, [])

  const run = useCallback(() => {
    if (frame.current) return
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let previous: number | null = null
    const tick = (now: number) => {
      const current = state.current, { length, draw } = latest.current
      const passed = previous === null ? 1 / 60 : Math.min(0.05, (now - previous) / 1000)
      previous = now
      if (current.playing) current.target = (current.target ?? 0) + passed
      if (current.target !== null && current.target >= length) { current.target = null; current.playing = false }
      const goal = current.target ?? length
      const next = current.shown + (goal - current.shown) * (still ? 1 : 1 - Math.exp(-passed / FOLLOW))
      current.shown = Math.abs(goal - next) <= CLOSE ? goal : next
      draw(current.shown, goal)
      publish()
      frame.current = current.playing || current.shown !== goal ? requestAnimationFrame(tick) : 0
    }
    frame.current = requestAnimationFrame(tick)
  }, [publish])

  useLayoutEffect(() => {
    latest.current = { length, draw }
    draw(state.current.shown, state.current.target ?? length)
    if (state.current.shown !== (state.current.target ?? length)) run()
  })
  useEffect(() => () => { cancelAnimationFrame(frame.current); frame.current = 0 }, [])

  const toggle = useCallback(() => {
    const now = state.current
    if (!now.playing && now.target === null) { now.target = 0; now.shown = 0 }
    now.playing = !now.playing
    publish(); run()
  }, [publish, run])
  const seek = useCallback((position: number) => {
    state.current.playing = false
    state.current.target = position >= latest.current.length - 0.02 ? null : position
    publish(); run()
  }, [publish, run])
  return { ...view, toggle, seek }
}
