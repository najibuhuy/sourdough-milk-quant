import type { Bar } from './types'

/** Heikin Ashi, Renko, anchored VWAP and volume profiles, after OpenBar's
 *  charttypes.go, avwap.go and vpvr.go (MIT, (c) 2026 margbug01). */

export function heikinAshi(bars: Bar[]): Bar[] {
  const out = new Array<Bar>(bars.length)
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i]
    const c = (b.o + b.h + b.l + b.c) / 4
    const o = i > 0 ? (out[i - 1].o + out[i - 1].c) / 2 : (b.o + b.c) / 2
    out[i] = { t: b.t, o, h: Math.max(b.h, o, c), l: Math.min(b.l, o, c), c, v: b.v }
  }
  return out
}

/** Wilder's ATR of the whole series, for Renko's automatic brick. */
export function wilderATR(bars: Bar[], period = 14): number {
  const n = bars.length
  if (n === 0) return 0
  const tr = (i: number) => {
    const b = bars[i]
    if (i === 0) return b.h - b.l
    const pc = bars[i - 1].c
    return Math.max(b.h - b.l, Math.abs(b.h - pc), Math.abs(b.l - pc))
  }
  if (n >= period) {
    let atr = 0
    for (let i = 0; i < period; i++) atr += tr(i)
    atr /= period
    for (let i = period; i < n; i++) atr = (atr * (period - 1) + tr(i)) / period
    if (atr > 0) return atr
  }
  let sum = 0
  for (const b of bars) sum += Math.max(0, b.h - b.l)
  return sum / n || Math.max(Math.abs(bars[0].c) * 0.005, 1e-8)
}

const MAX_BRICKS = 10_000

/** Renko bricks from closes. `box` 0 takes ATR(14). Volume is conserved: what
 *  traded since the last brick is shared by the new ones. */
export function renko(bars: Bar[], box: number): { bars: Bar[]; size: number } {
  if (bars.length === 0) return { bars: [], size: 0 }
  const size = box > 0 ? box : wilderATR(bars)
  const eps = size * 1e-9
  const out: Bar[] = []
  let top = bars[0].c
  let bot = top
  let vol = bars[0].v
  for (let i = 1; i < bars.length; i++) {
    const b = bars[i]
    vol += b.v
    const start = out.length
    while (b.c >= top + size - eps && out.length < MAX_BRICKS) {
      out.push({ t: 0, o: top, h: top + size, l: top, c: top + size, v: 0 })
      bot = top
      top += size
    }
    while (b.c <= bot - size + eps && out.length < MAX_BRICKS) {
      out.push({ t: 0, o: bot, h: bot, l: bot - size, c: bot - size, v: 0 })
      top = bot
      bot -= size
    }
    const k = out.length - start
    for (let j = 0; j < k; j++) {
      const brick = out[start + j]
      // several bricks of one bar still need times that go up
      brick.t = Math.max(b.t + j, start + j > 0 ? out[start + j - 1].t + 1 : 0)
      brick.v = vol / k
    }
    if (k > 0) vol = 0
  }
  if (out.length === 0) {
    const last = bars[bars.length - 1]
    const o = bars[0].c
    out.push({ t: last.t, o, h: Math.max(o, last.c), l: Math.min(o, last.c), c: last.c, v: vol })
  } else {
    out[out.length - 1].v += vol
  }
  return { bars: out, size }
}

/** First index whose time is at or after `t`; bars.length when none is. */
export function lowerBound(bars: Bar[], t: number): number {
  let lo = 0
  let hi = bars.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (bars[mid].t < t) lo = mid + 1
    else hi = mid
  }
  return lo
}

export interface AnchoredVwap {
  start: number
  vwap: number[]
  dev: number[]
}

/** VWAP and its volume-weighted deviation from the first bar at or after `t`.
 *  Without any volume (forex) every bar weighs the same. */
export function anchoredVwap(bars: Bar[], t: number): AnchoredVwap | null {
  const start = lowerBound(bars, t)
  if (start >= bars.length) return null
  let hasVol = false
  for (let i = start; i < bars.length && !hasVol; i++) hasVol = bars[i].v > 0
  const vwap: number[] = []
  const dev: number[] = []
  let sum = 0
  let mean = 0
  let m2 = 0
  let sd = 0
  for (let i = start; i < bars.length; i++) {
    const b = bars[i]
    const tp = (b.h + b.l + b.c) / 3
    const w = hasVol ? Math.max(0, b.v || 0) : 1
    if (w > 0) {
      sum += w
      const d = tp - mean
      mean += (w / sum) * d
      m2 += w * d * (tp - mean)
      sd = Math.sqrt(Math.max(m2 / sum, 0))
    }
    vwap.push(sum > 0 ? mean : tp)
    dev.push(sd)
  }
  return { start, vwap, dev }
}

export interface ProfileRow {
  lo: number
  hi: number
  up: number
  down: number
}

export interface VolumeProfile {
  rows: ProfileRow[]
  /** row indices */
  poc: number
  vah: number
  val: number
  max: number
  total: number
}

/** Volume by price over bars[from..to): each bar's volume is spread over the
 *  rows its range spans; the value area grows from the POC two rows at a time
 *  towards the heavier side. */
export function volumeProfile(
  bars: Bar[], from: number, to: number, rows: number, vaPct: number,
): VolumeProfile | null {
  let lo = Infinity
  let hi = -Infinity
  for (let i = from; i < to; i++) {
    if (bars[i].l < lo) lo = bars[i].l
    if (bars[i].h > hi) hi = bars[i].h
  }
  if (!(hi > lo) || rows < 1) return null
  const step = (hi - lo) / rows
  const out: ProfileRow[] = []
  for (let i = 0; i < rows; i++) {
    out.push({ lo: lo + i * step, hi: i === rows - 1 ? hi : lo + (i + 1) * step, up: 0, down: 0 })
  }
  const rowOf = (p: number) => Math.min(rows - 1, Math.max(0, Math.floor((p - lo) / step)))
  for (let i = from; i < to; i++) {
    const b = bars[i]
    if (!(b.v > 0)) continue
    const side = b.c >= b.o ? 'up' : 'down'
    const r0 = rowOf(b.l)
    const r1 = rowOf(b.h)
    if (r0 === r1 || b.h <= b.l) {
      out[rowOf(b.h <= b.l ? b.c : b.l)][side] += b.v
      continue
    }
    for (let r = r0; r <= r1; r++) {
      const share = Math.min(b.h, out[r].hi) - Math.max(b.l, out[r].lo)
      if (share > 0) out[r][side] += (b.v * share) / (b.h - b.l)
    }
  }
  const vol = (r: number) => out[r].up + out[r].down
  const mid = (rows - 1) / 2
  let total = 0
  let max = 0
  let poc = 0
  for (let r = 0; r < rows; r++) {
    const v = vol(r)
    total += v
    if (v > max || (v === max && Math.abs(r - mid) < Math.abs(poc - mid))) {
      max = v
      poc = r
    }
  }
  if (total <= 0) return null
  let val = poc
  let vah = poc
  let acc = vol(poc)
  const target = (total * vaPct) / 100
  while (acc < target && (val > 0 || vah < rows - 1)) {
    const above = Math.min(2, rows - 1 - vah)
    const below = Math.min(2, val)
    let va = 0
    let vb = 0
    for (let k = 1; k <= above; k++) va += vol(vah + k)
    for (let k = 1; k <= below; k++) vb += vol(val - k)
    if (below === 0 || (above > 0 && va >= vb)) {
      for (let k = 0; k < above && acc < target; k++) acc += vol(++vah)
    } else {
      for (let k = 0; k < below && acc < target; k++) acc += vol(--val)
    }
  }
  return { rows: out, poc, vah, val, max, total }
}

/** Index of a time among the bars: between two of them, before the first and
 *  past the last, where `step` (ms) is a bar's length. */
export function barIndex(b: Bar[], t: number, step: number): number {
  const n = b.length
  if (n === 0) return 0
  if (t <= b[0].t) return (t - b[0].t) / step
  if (t >= b[n - 1].t) return n - 1 + (t - b[n - 1].t) / step
  const i = lowerBound(b, t)
  if (b[i].t === t) return i
  return i - 1 + (t - b[i - 1].t) / (b[i].t - b[i - 1].t)
}
