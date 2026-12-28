import { createStore } from '../lib/tinyStore'
import { seriesOf } from './feed'
import { intervalMs } from './interval'
import { lowerBound } from './transforms'
import type { Bar, Replay } from './types'
import { uid } from './util'
import { activeCell, session, toast } from './workspace'

/** Bar replay with simulated trading. A clock runs over the history; every
 *  chart of that market shows only bars that had closed by then, so switching
 *  to a larger interval can't give the future away. */

/** When the bar at `i` was over: the next one's start, which also covers
 *  sessions and holidays. */
const endOf = (bars: Bar[], i: number, interval: string) =>
  i + 1 < bars.length ? bars[i + 1].t : bars[i].t + intervalMs(interval)

/** How many of `bars` had closed at `clock`. */
export function closedBy(bars: Bar[], clock: number, interval: string): number {
  let n = lowerBound(bars, clock)
  while (n > 0 && endOf(bars, n - 1, interval) > clock) n--
  return n
}

export interface PaperPosition {
  id: string
  side: 1 | -1
  qty: number
  entry: number
  entryT: number
  tp: number | null
  sl: number | null
}

export interface PaperTrade extends PaperPosition {
  exit: number
  exitT: number
  pnl: number
  reason: 'close' | 'target' | 'stop'
}

export interface PaperState {
  start: number
  /** realized: start and what closed trades made, fees off */
  balance: number
  /** percent of a fill's value */
  fee: number
  positions: PaperPosition[]
  trades: PaperTrade[]
  equity: { t: number; v: number }[]
}

const fresh = (start = 10_000, fee = 0.05): PaperState => ({
  start, balance: start, fee, positions: [], trades: [], equity: [],
})

export const paper = createStore<PaperState>(fresh())

/** Where each step forward came from, for stepping back. */
let past: { clock: number; paper: PaperState }[] = []

export const pnlOf = (p: PaperPosition, price: number) => (price - p.entry) * p.side * p.qty

export const equityAt = (s: PaperState, price: number) =>
  s.balance + s.positions.reduce((sum, p) => sum + pnlOf(p, price), 0)

/** One bar over the open positions. When a bar reaches both the stop and the
 *  target, the stop counts: which came first can't be known, and the other
 *  guess flatters. An open past the stop fills at the open. */
export function runBar(s: PaperState, bar: Bar): PaperState {
  const open: PaperPosition[] = []
  const trades = [...s.trades]
  let balance = s.balance
  for (const p of s.positions) {
    const reach = (level: number, up: boolean) => (up ? bar.h >= level : bar.l <= level)
    let exit: number | null = null
    let reason: PaperTrade['reason'] = 'stop'
    if (p.sl !== null && reach(p.sl, p.side < 0)) {
      exit = p.side > 0 ? Math.min(bar.o, p.sl) : Math.max(bar.o, p.sl)
    } else if (p.tp !== null && reach(p.tp, p.side > 0)) {
      exit = p.side > 0 ? Math.max(bar.o, p.tp) : Math.min(bar.o, p.tp)
      reason = 'target'
    }
    if (exit === null) {
      open.push(p)
      continue
    }
    const t = closeAt(p, exit, bar.t, reason, s.fee)
    balance += t.pnl
    trades.push(t)
  }
  const next = { ...s, positions: open, trades, balance }
  return { ...next, equity: [...s.equity, { t: bar.t, v: equityAt(next, bar.c) }] }
}

/** The entry's fee was taken when it opened; the trade's result has both. */
function closeAt(p: PaperPosition, exit: number, exitT: number, reason: PaperTrade['reason'], fee: number): PaperTrade {
  return { ...p, exit, exitT, reason, pnl: pnlOf(p, exit) - ((p.entry + exit) * p.qty * fee) / 100 }
}

/** The replayed market's bars in the active chart's interval, or null. */
function track() {
  const r = session.get().replay
  if (!r) return null
  const c = activeCell()
  const interval = c.interval
  const s = seriesOf(r.id, interval)
  return { r, s, interval, n: closedBy(s.bars, r.clock, interval) }
}

/** The newest bar the replay shows. */
export function replayBar(): Bar | null {
  const k = track()
  return k && k.n > 0 ? k.s.bars[k.n - 1] : null
}

export function startReplay(id: string, interval: string, t: number) {
  const bars = seriesOf(id, interval).bars
  const i = Math.min(lowerBound(bars, t), bars.length - 1)
  if (i < 0) return
  past = []
  const old = paper.get()
  paper.set(fresh(old.start, old.fee))
  session.set({ picking: false, replay: { id, clock: endOf(bars, i, interval), playing: false, speed: 1 } })
}

export function stopReplay() {
  setPlaying(false)
  past = []
  session.set({ replay: null, picking: false })
}

const patch = (p: Partial<Replay>) => {
  const r = session.get().replay
  if (r) session.set({ replay: { ...r, ...p } })
}

export function stepReplay(): boolean {
  const k = track()
  if (!k) return false
  if (k.n >= k.s.bars.length) {
    setPlaying(false)
    toast('Replay reached the newest candle')
    return false
  }
  past.push({ clock: k.r.clock, paper: paper.get() })
  if (past.length > 5000) past.shift()
  const bar = k.s.bars[k.n]
  paper.set(runBar(paper.get(), bar))
  patch({ clock: endOf(k.s.bars, k.n, k.interval) })
  return true
}

/** One step back: the clock and the account as they were. */
export function backReplay() {
  setPlaying(false)
  const p = past.pop()
  if (p) {
    paper.set(p.paper)
    patch({ clock: p.clock })
    return
  }
  const k = track()
  if (!k || k.n < 2) return
  if (paper.get().positions.length > 0) {
    toast('Close the open positions to go back past where the replay started', true)
    return
  }
  patch({ clock: k.s.bars[k.n - 1].t })
}

let timer: ReturnType<typeof setInterval> | null = null
export function setPlaying(on: boolean, speed = session.get().replay?.speed ?? 1) {
  if (timer) clearInterval(timer)
  timer = null
  patch({ playing: on, speed })
  if (on) timer = setInterval(() => stepReplay(), 1000 / speed)
}

export function paperOrder(side: 1 | -1, qty: number, sl: number | null, tp: number | null) {
  const b = replayBar()
  if (!b || !(qty > 0)) return
  const s = paper.get()
  if ((sl !== null && (b.c - sl) * side <= 0) || (tp !== null && (tp - b.c) * side <= 0)) {
    toast('Stop and target must be on their own sides of the price', true)
    return
  }
  const p: PaperPosition = { id: uid(), side, qty, entry: b.c, entryT: b.t, sl, tp }
  paper.set({ positions: [...s.positions, p] })
}

export function closePosition(id: string) {
  const b = replayBar()
  const s = paper.get()
  const p = s.positions.find((x) => x.id === id)
  if (!b || !p) return
  const t = closeAt(p, b.c, b.t, 'close', s.fee)
  paper.set({
    positions: s.positions.filter((x) => x.id !== id), trades: [...s.trades, t], balance: s.balance + t.pnl,
  })
}

/** A stop or target dragged on the chart. */
export function movePositionLevel(id: string, kind: 'sl' | 'tp', price: number) {
  const b = replayBar()
  paper.set((s) => ({
    positions: s.positions.map((p) => {
      if (p.id !== id || !b) return p
      const ok = kind === 'sl' ? (b.c - price) * p.side > 0 : (price - b.c) * p.side > 0
      return ok ? { ...p, [kind]: price } : p
    }),
  }))
}

export const setPaperAccount = (start: number, fee: number) => paper.set(fresh(start, fee))

export function paperStats(s: PaperState) {
  const wins = s.trades.filter((t) => t.pnl > 0)
  const losses = s.trades.filter((t) => t.pnl <= 0)
  const sum = (a: PaperTrade[]) => a.reduce((x, t) => x + t.pnl, 0)
  let peak = s.start
  let dd = 0
  for (const e of s.equity) {
    peak = Math.max(peak, e.v)
    dd = Math.max(dd, (peak - e.v) / peak)
  }
  return {
    net: s.balance - s.start,
    trades: s.trades.length,
    winRate: s.trades.length ? (wins.length / s.trades.length) * 100 : NaN,
    profitFactor: losses.length ? sum(wins) / Math.abs(sum(losses) || 1) : wins.length ? Infinity : NaN,
    maxDrawdown: dd * 100,
  }
}
