import type { Bar, Drawing, DrawingStyle, Level, LineStyle, Point } from './types'
import { anchoredVwap, lowerBound, volumeProfile } from './transforms'
import { fmtDateTime, fmtSpan } from './time'
import { alpha, fmtDec, fmtShort, uid } from './util'

/** The drawing tools: OpenBar's thirty (icons from its drawing.go, MIT,
 *  (c) 2026 margbug01). A drawing turns into primitives in pixels, and both
 *  painting and hit-testing read those, so what is drawn is what is clicked. */

export interface Mapper {
  bars: Bar[]
  /** pane size and place in px */
  w: number
  top: number
  h: number
  decimals: number
  tz: string
  x: (t: number) => number
  y: (p: number) => number
  tAt: (x: number) => number
  pAt: (y: number) => number
  idx: (t: number) => number
  tOfIdx: (i: number) => number
}

export type XY = [number, number]

export type Prim =
  | { k: 'poly'; pts: XY[]; color?: string; w?: number; dash?: LineStyle; closed?: boolean; fill?: string; arrow?: 'end' | 'both' }
  | { k: 'ellipse'; cx: number; cy: number; rx: number; ry: number; color: string; w: number; dash: LineStyle; fill?: string }
  | { k: 'text'; x: number; y: number; text: string; color: string; size: number; align: 'left' | 'center' | 'right'; base?: 'top' | 'middle' | 'bottom'; bg?: string; ghost?: boolean }

export interface Handle {
  x: number
  y: number
  cursor?: string
  move: (points: Point[], to: Point) => Point[]
}

export interface Tool {
  kind: string
  label: string
  /** clicks it takes; 0 freehand, -1 as many as wanted */
  points: number
  group: 'line' | 'shape' | 'fib' | 'measure' | 'note'
  /** inside a 16×16 viewBox */
  icon: string
}

export const TOOLS: Tool[] = [
  { kind: 'trend', label: 'Trend line', points: 2, group: 'line', icon: "<path d='M4.4 11.6 11.6 4.4'/><circle cx='3.4' cy='12.6' r='1.4'/><circle cx='12.6' cy='3.4' r='1.4'/>" },
  { kind: 'ray', label: 'Ray', points: 2, group: 'line', icon: "<circle cx='3.4' cy='12.6' r='1.4'/><path d='M4.4 11.6 14 2M10 2h4v4'/>" },
  { kind: 'hline', label: 'Horizontal line', points: 1, group: 'line', icon: "<path d='M1.5 8h4.6M9.9 8h4.6'/><circle cx='8' cy='8' r='1.6'/>" },
  { kind: 'hray', label: 'Horizontal ray', points: 1, group: 'line', icon: "<circle cx='3.5' cy='8' r='1.6'/><path d='M5.3 8h9.2'/>" },
  { kind: 'vline', label: 'Vertical line', points: 1, group: 'line', icon: "<path d='M8 1.5v4.6M8 9.9v4.6'/><circle cx='8' cy='8' r='1.6'/>" },
  { kind: 'channel', label: 'Parallel channel', points: 3, group: 'line', icon: "<path d='M2 9.5 9.5 2M6.5 14 14 6.5'/><path d='M4.5 11.5l7-7' stroke-dasharray='1.4 1.8'/>" },
  { kind: 'path', label: 'Path', points: -1, group: 'line', icon: "<path d='M2.5 13 6 7.5l3.5 3L13.5 3'/><path d='M10.2 3.4l3.3-.4-.4 3.3'/>" },
  { kind: 'fib', label: 'Fib retracement', points: 2, group: 'fib', icon: "<path d='M2 3h12M2 6h12M2 8.5h12M2 13h12'/>" },
  { kind: 'fib_ext', label: 'Trend-based fib extension', points: 3, group: 'fib', icon: "<path d='M2 13.5 5 8l2.5 3.5' stroke-dasharray='1.4 1.6'/><path d='M7.5 11.5H14M7.5 8.5H14M7.5 5.5H14M7.5 2.5H14'/>" },
  { kind: 'fib_channel', label: 'Fib channel', points: 3, group: 'fib', icon: "<path d='M2 7.5 7.5 2M2 11 11 2M2 14.5 14.5 2M5.5 14.5 14.5 5.5'/>" },
  { kind: 'gann_box', label: 'Gann box', points: 2, group: 'fib', icon: "<rect x='2.5' y='2.5' width='11' height='11'/><path d='M2.5 13.5 13.5 2.5M2.5 2.5l11 11M8 2.5v11M2.5 8h11' stroke-width='.8'/>" },
  { kind: 'rect', label: 'Rectangle', points: 2, group: 'shape', icon: "<rect x='2.5' y='4' width='11' height='8' rx='1'/>" },
  { kind: 'rotrect', label: 'Rotated rectangle', points: 3, group: 'shape', icon: "<path d='M2.5 9.5 8.5 3.5l5 5-6 6z'/>" },
  { kind: 'circle', label: 'Circle', points: 2, group: 'shape', icon: "<circle cx='8' cy='8' r='5.5'/>" },
  { kind: 'ellipse', label: 'Ellipse', points: 2, group: 'shape', icon: "<ellipse cx='8' cy='8' rx='5.5' ry='4'/>" },
  { kind: 'triangle', label: 'Triangle', points: 3, group: 'shape', icon: "<path d='M8 2.8 13.5 13H2.5z'/>" },
  { kind: 'curve', label: 'Curve', points: 3, group: 'shape', icon: "<path d='M2.5 12Q8 2 13.5 12'/>" },
  { kind: 'double_curve', label: 'Double curve', points: 4, group: 'shape', icon: "<path d='M2 12C5 2 11 14 14 4'/>" },
  { kind: 'brush', label: 'Brush', points: 0, group: 'shape', icon: "<path d='M13.5 2.5 7.8 8.2'/><path d='M7.2 8.8c-1.6-.3-3 .7-3.1 2.2-.1 1.3-.9 2-1.6 2.5 2.4.5 5.5-.3 5.9-2.8z'/>" },
  { kind: 'long', label: 'Long position', points: 1, group: 'measure', icon: "<rect x='2' y='2.5' width='12' height='11' rx='1'/><path d='M2 9.5h12M8 7.5v-3M6.3 6 8 4.3 9.7 6'/>" },
  { kind: 'short', label: 'Short position', points: 1, group: 'measure', icon: "<rect x='2' y='2.5' width='12' height='11' rx='1'/><path d='M2 6.5h12M8 8.5v3M6.3 10 8 11.7 9.7 10'/>" },
  { kind: 'range', label: 'Price range', points: 2, group: 'measure', icon: "<path d='M8 3.5v9M5.8 5.5 8 3.2l2.2 2.3M5.8 10.5 8 12.8l2.2-2.3M3 2.5h10M3 13.5h10'/>" },
  { kind: 'avwap', label: 'Anchored VWAP', points: 1, group: 'measure', icon: "<circle cx='3' cy='11.5' r='1.7' fill='currentColor'/><path d='M4.5 10.6C7 9.6 10 8 14 5.5'/><path d='M5 8.2C7.8 6.8 10.8 5 14 2.5' stroke-dasharray='1.6 1.8'/>" },
  { kind: 'vprange', label: 'Fixed range volume profile', points: 2, group: 'measure', icon: "<path d='M2.5 2v12M13.5 2v12'/><path d='M4.5 4.5h4M4.5 7h7M4.5 9.5h5M4.5 12h2.5'/>" },
  { kind: 'text', label: 'Text', points: 1, group: 'note', icon: "<path d='M3 3.5h10M8 3.5v10M6 13.5h4'/>" },
  { kind: 'callout', label: 'Callout', points: 2, group: 'note', icon: "<path d='M3.5 2.5h9a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H8l-3 3v-3H3.5a1 1 0 0 1-1-1v-5a1 1 0 0 1 1-1z'/><path d='M5.5 5.5h5'/>" },
  { kind: 'arrow_up', label: 'Arrow up', points: 1, group: 'note', icon: "<path d='M8 2.5 13 8h-3v5.5H6V8H3z'/>" },
  { kind: 'arrow_down', label: 'Arrow down', points: 1, group: 'note', icon: "<path d='M8 13.5 13 8h-3V2.5H6V8H3z'/>" },
]

export const toolOf = (kind: string) => TOOLS.find((t) => t.kind === kind)

/** Tools that only make sense over the candles, not in an indicator's pane. */
export const CANDLES_ONLY = new Set(['long', 'short', 'avwap', 'vprange'])

const LVL = (v: number, color: string, on = true): Level => ({ v, on, color })
const FIB: Level[] = [
  LVL(0, '#787b86'), LVL(0.236, '#f23645'), LVL(0.382, '#ff9800'), LVL(0.5, '#4caf50'),
  LVL(0.618, '#089981'), LVL(0.786, '#00bcd4'), LVL(1, '#787b86'), LVL(1.272, '#2962ff', false),
  LVL(1.618, '#2962ff'), LVL(2.618, '#f23645', false), LVL(3.618, '#9c27b0', false),
]
const GANN: Level[] = [
  LVL(0, '#787b86'), LVL(0.25, '#ff9800'), LVL(0.382, '#00bcd4'), LVL(0.5, '#4caf50'),
  LVL(0.618, '#089981'), LVL(0.75, '#2962ff'), LVL(1, '#787b86'),
]

export function defaultStyle(kind: string): DrawingStyle {
  const s: DrawingStyle = {
    color: '#3987e5', width: 1.5, dash: 'solid', fill: '', text: '', fontSize: 13,
    extendL: false, extendR: false,
  }
  switch (kind) {
    case 'channel': case 'rect': case 'rotrect': case 'circle': case 'ellipse': case 'triangle':
      return { ...s, fill: 'rgba(57,135,229,0.12)' }
    case 'fib': return { ...s, color: '#787b86', width: 1, fill: 'levels', levels: FIB.map((l) => ({ ...l })) }
    case 'fib_ext': case 'fib_channel':
      return { ...s, color: '#787b86', width: 1, fill: 'levels', levels: FIB.map((l) => ({ ...l })) }
    case 'gann_box': return { ...s, color: '#787b86', width: 1, levels: GANN.map((l) => ({ ...l })) }
    case 'avwap': return { ...s, color: '#fab219', bands: 0 }
    case 'vprange': return { ...s, rows: 24 }
    case 'text': return { ...s, text: 'Text', color: '#fab219', fontSize: 14 }
    case 'callout': return { ...s, text: 'Note', fill: 'rgba(57,135,229,0.9)' }
    case 'arrow_up': return { ...s, color: '#0ca30c' }
    case 'arrow_down': return { ...s, color: '#e66767' }
    case 'long': case 'short': return { ...s, account: 10_000, risk: 1 }
    case 'brush': return { ...s, width: 2 }
    default: return s
  }
}

/** A drawing just begun at `at`; every point starts there. */
export function startDrawing(kind: string, at: Point, style: DrawingStyle, m: Mapper): Drawing {
  const d: Drawing = { id: uid(), kind, points: [at], style }
  const n = toolOf(kind)?.points ?? 1
  if (kind === 'long' || kind === 'short') {
    // entered with one click: stop a twentieth of the screen away, target twice that
    const risk = Math.abs(m.pAt(m.top) - m.pAt(m.top + m.h)) * 0.05 * (kind === 'long' ? 1 : -1)
    const end = m.tOfIdx(m.idx(at.t) + 20)
    d.points = [at, { t: at.t, p: at.p + 2 * risk }, { t: at.t, p: at.p - risk }, { t: end, p: at.p }]
  } else {
    while (d.points.length < n) d.points.push(at)
  }
  return d
}

// --------------------------------------------------------------- geometry

const lerp = (a: XY, b: XY, f: number): XY => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]

/** The segment carried on to the pane's edges on the sides asked for. */
function extended(a: XY, b: XY, left: boolean, right: boolean, m: Mapper): [XY, XY] {
  if (!left && !right) return [a, b]
  if (a[0] === b[0] && a[1] === b[1]) return [a, b]
  // "right" is past b when b is the later point, past a otherwise
  const forward = b[0] >= a[0]
  const past = (from: XY, to: XY): XY => {
    const dx = to[0] - from[0]
    const dy = to[1] - from[1]
    if (Math.abs(dx) < 1e-6) return [to[0], dy > 0 ? m.top + m.h + 10 : m.top - 10]
    const edge = dx > 0 ? m.w + 10 : -10
    if ((dx > 0 && to[0] > edge) || (dx < 0 && to[0] < edge)) return to
    return [edge, from[1] + (dy * (edge - from[0])) / dx]
  }
  const a2 = (forward ? left : right) ? past(b, a) : a
  const b2 = (forward ? right : left) ? past(a, b) : b
  return [a2, b2]
}

const line = (pts: XY[], s: DrawingStyle, over: Partial<Extract<Prim, { k: 'poly' }>> = {}): Prim => ({
  k: 'poly', pts, color: s.color, w: s.width, dash: s.dash, ...over,
})

const label = (
  x: number, y: number, text: string, color: string, size = 11,
  align: 'left' | 'center' | 'right' = 'left', base: 'top' | 'middle' | 'bottom' = 'middle', bg?: string,
): Prim => ({ k: 'text', x, y, text, color, size, align, base, bg })

export interface RangeStats {
  dp: number
  pct: number
  bars: number
  span: number
  volume: number
}

export function rangeStats(a: Point, b: Point, m: Mapper): RangeStats {
  const i0 = Math.round(m.idx(Math.min(a.t, b.t)))
  const i1 = Math.round(m.idx(Math.max(a.t, b.t)))
  let volume = 0
  for (let i = Math.max(0, i0); i <= Math.min(m.bars.length - 1, i1); i++) volume += m.bars[i].v || 0
  return {
    dp: b.p - a.p,
    pct: a.p ? ((b.p - a.p) / Math.abs(a.p)) * 100 : NaN,
    bars: b.t >= a.t ? i1 - i0 : i0 - i1,
    span: b.t - a.t,
    volume,
  }
}

function statsLines(a: Point, b: Point, m: Mapper): string[] {
  const s = rangeStats(a, b, m)
  const sign = s.dp >= 0 ? '+' : ''
  return [
    `${sign}${fmtDec(s.dp, m.decimals)} (${sign}${s.pct.toFixed(2)}%)`,
    `${s.bars} bars, ${fmtSpan(s.span)}`,
    ...(s.volume > 0 ? [`Vol ${fmtShort(s.volume)}`] : []),
  ]
}

const GOOD = '#26a69a'
const BAD = '#ef5350'

export function positionOf(d: Drawing) {
  const [e, tp, sl] = d.points
  const risk = Math.abs(e.p - sl.p)
  const money = ((d.style.account ?? 10_000) * (d.style.risk ?? 1)) / 100
  const qty = risk > 0 ? money / risk : 0
  return { qty, money, win: qty * Math.abs(tp.p - e.p), ratio: risk > 0 ? Math.abs(tp.p - e.p) / risk : NaN }
}

export const levelsOf = (d: Drawing) =>
  (d.style.levels ?? []).filter((l) => l.on).sort((a, b) => a.v - b.v)

/** The prices a fib drawing's levels are at. */
export function levelPrice(d: Drawing, v: number): number {
  const [a, b, c] = d.points
  if (d.kind === 'fib_ext') return c.p + (b.p - a.p) * v
  return b.p + (a.p - b.p) * v
}

/** Where a trend line's price is at time `t` (as drawn, so straight in pixels
 *  on a log scale too); NaN off its ends. */
export function linePriceAt(d: Drawing, t: number, m: Mapper): number {
  if (d.kind === 'hline') return d.points[0].p
  if (d.kind === 'hray') return t >= d.points[0].t ? d.points[0].p : NaN
  if (d.kind !== 'trend' && d.kind !== 'ray') return NaN
  const xs = d.points.slice(0, 2).map((p): XY => [m.idx(p.t), m.y(p.p)])
  const [a, b] = xs[0][0] <= xs[1][0] ? xs : [xs[1], xs[0]]
  const i = m.idx(t)
  const fwd = d.points[1].t >= d.points[0].t
  const right = d.style.extendR || (d.kind === 'ray' && fwd)
  const left = d.style.extendL || (d.kind === 'ray' && !fwd)
  if (a[0] === b[0] || (i < a[0] && !left) || (i > b[0] && !right)) return NaN
  return m.pAt(a[1] + ((b[1] - a[1]) * (i - a[0])) / (b[0] - a[0]))
}

function curvePts(a: XY, c1: XY, c2: XY, b: XY): XY[] {
  const out: XY[] = []
  for (let k = 0; k <= 32; k++) {
    const t = k / 32
    const u = 1 - t
    const f = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t]
    out.push([
      f[0] * a[0] + f[1] * c1[0] + f[2] * c2[0] + f[3] * b[0],
      f[0] * a[1] + f[1] * c1[1] + f[2] * c2[1] + f[3] * b[1],
    ])
  }
  return out
}

/** Everything a drawing is made of, in pixels. */
export function primsOf(d: Drawing, m: Mapper): Prim[] {
  const s = d.style
  const P = d.points.map((p): XY => [m.x(p.t), m.y(p.p)])
  const out: Prim[] = []
  const bottom = m.top + m.h
  const fillLevels = s.fill === 'levels'

  switch (d.kind) {
    case 'trend': case 'ray': {
      const fwd = P[1][0] >= P[0][0]
      const right = s.extendR || (d.kind === 'ray' && fwd)
      const left = s.extendL || (d.kind === 'ray' && !fwd)
      out.push(line(extended(P[0], P[1], left, right, m), s))
      if (s.showStats) {
        statsLines(d.points[0], d.points[1], m).forEach((t, i) =>
          out.push(label(P[1][0] + 8, P[1][1] + 14 * i, t, s.color, 11)))
      }
      if (s.text) {
        const mid = lerp(P[0], P[1], 0.5)
        out.push(label(mid[0], mid[1] - 6, s.text, s.color, s.fontSize, 'center', 'bottom'))
      }
      break
    }
    case 'hline': case 'hray': {
      const x0 = d.kind === 'hray' ? P[0][0] : -10
      out.push(line([[x0, P[0][1]], [m.w + 10, P[0][1]]], s))
      if (s.text) out.push(label(m.w - 8, P[0][1] - 4, s.text, s.color, s.fontSize, 'right', 'bottom'))
      break
    }
    case 'vline':
      out.push(line([[P[0][0], m.top], [P[0][0], bottom]], s))
      if (s.text) out.push(label(P[0][0] + 5, m.top + 8, s.text, s.color, s.fontSize, 'left', 'top'))
      break
    case 'channel': {
      const off = channelOffset(P)
      const a2: XY = [P[0][0], P[0][1] + off]
      const b2: XY = [P[1][0], P[1][1] + off]
      const [a, b] = extended(P[0], P[1], s.extendL, s.extendR, m)
      const [c, e] = extended(a2, b2, s.extendL, s.extendR, m)
      if (s.fill) out.push({ k: 'poly', pts: [a, b, e, c], closed: true, fill: s.fill })
      out.push(line([a, b], s), line([c, e], s))
      out.push(line([lerp(a, c, 0.5), lerp(b, e, 0.5)], s, { dash: 'dashed', w: 1 }))
      break
    }
    case 'path': case 'brush':
      if (P.length > 1) out.push(line(P, s, { arrow: d.kind === 'path' ? 'end' : undefined }))
      break
    case 'rect': {
      const [a, b] = P
      const x0 = s.extendL ? -10 : Math.min(a[0], b[0])
      const x1 = s.extendR ? m.w + 10 : Math.max(a[0], b[0])
      out.push(line([[x0, a[1]], [x1, a[1]], [x1, b[1]], [x0, b[1]]], s, { closed: true, fill: s.fill || undefined }))
      if (s.text) out.push(label((x0 + x1) / 2, (a[1] + b[1]) / 2, s.text, s.color, s.fontSize, 'center'))
      break
    }
    case 'rotrect': {
      const [a, b, c] = P
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
      const n: XY = [-(b[1] - a[1]) / len, (b[0] - a[0]) / len]
      const h = (c[0] - a[0]) * n[0] + (c[1] - a[1]) * n[1]
      const o: XY = [n[0] * h, n[1] * h]
      out.push(line([a, b, [b[0] + o[0], b[1] + o[1]], [a[0] + o[0], a[1] + o[1]]], s, { closed: true, fill: s.fill || undefined }))
      break
    }
    case 'triangle':
      out.push(line(P, s, { closed: true, fill: s.fill || undefined }))
      break
    case 'circle': {
      const r = Math.hypot(P[1][0] - P[0][0], P[1][1] - P[0][1])
      out.push({ k: 'ellipse', cx: P[0][0], cy: P[0][1], rx: r, ry: r, color: s.color, w: s.width, dash: s.dash, fill: s.fill || undefined })
      break
    }
    case 'ellipse':
      out.push({
        k: 'ellipse', cx: (P[0][0] + P[1][0]) / 2, cy: (P[0][1] + P[1][1]) / 2,
        rx: Math.abs(P[1][0] - P[0][0]) / 2, ry: Math.abs(P[1][1] - P[0][1]) / 2,
        color: s.color, w: s.width, dash: s.dash, fill: s.fill || undefined,
      })
      break
    case 'curve': {
      // through the third point halfway
      const c: XY = [2 * P[2][0] - (P[0][0] + P[1][0]) / 2, 2 * P[2][1] - (P[0][1] + P[1][1]) / 2]
      out.push(line(curvePts(P[0], lerp(P[0], c, 2 / 3), lerp(P[1], c, 2 / 3), P[1]), s, { fill: s.fill || undefined }))
      break
    }
    case 'double_curve':
      out.push(line(curvePts(P[0], P[2], P[3], P[1]), s))
      break
    case 'fib': case 'fib_ext': {
      const x = d.kind === 'fib' ? [P[0][0], P[1][0]] : [P[1][0], P[2][0]]
      const x0 = s.extendL ? -10 : Math.min(...x)
      const x1 = s.extendR ? m.w + 10 : Math.max(...x, x0 + 40)
      const lv = levelsOf(d)
      lv.forEach((l, i) => {
        const p = levelPrice(d, l.v)
        const y = m.y(p)
        const col = l.color ?? s.color
        if (fillLevels && i > 0) {
          const y0 = m.y(levelPrice(d, lv[i - 1].v))
          out.push({ k: 'poly', pts: [[x0, y0], [x1, y0], [x1, y], [x0, y]], closed: true, fill: alpha(col, 0.09) })
        }
        out.push(line([[x0, y], [x1, y]], s, { color: col }))
        out.push(label(Math.max(x0, 0) + (s.extendL ? 4 : -4), y, `${l.v} (${fmtDec(p, m.decimals)})`, col, 11, s.extendL ? 'left' : 'right'))
      })
      out.push(line(d.kind === 'fib' ? [P[0], P[1]] : [P[0], P[1], P[2]], s, { dash: 'dashed', w: 1 }))
      break
    }
    case 'fib_channel': {
      const off = channelOffset(P)
      const lv = levelsOf(d)
      let prev: [XY, XY] | null = null
      for (const l of lv) {
        const seg = extended([P[0][0], P[0][1] + off * l.v], [P[1][0], P[1][1] + off * l.v], s.extendL, s.extendR, m)
        const col = l.color ?? s.color
        if (fillLevels && prev) out.push({ k: 'poly', pts: [prev[0], prev[1], seg[1], seg[0]], closed: true, fill: alpha(col, 0.09) })
        out.push(line(seg, s, { color: col }), label(seg[0][0] - 4, seg[0][1], String(l.v), col, 11, 'right'))
        prev = seg
      }
      break
    }
    case 'gann_box': {
      const [a, b] = P
      out.push(line([a, [b[0], a[1]], b, [a[0], b[1]]], s, { closed: true, fill: alpha(s.color, 0.05) }))
      for (const l of levelsOf(d)) {
        const x = a[0] + (b[0] - a[0]) * l.v
        const y = a[1] + (b[1] - a[1]) * l.v
        const col = l.color ?? s.color
        out.push(line([[x, a[1]], [x, b[1]]], s, { color: col, w: 1 }), line([[a[0], y], [b[0], y]], s, { color: col, w: 1 }))
        out.push(label(Math.min(a[0], b[0]) - 4, y, String(l.v), col, 10, 'right'))
        out.push(label(x, Math.min(a[1], b[1]) - 4, String(l.v), col, 10, 'center', 'bottom'))
      }
      out.push(line([a, b], s, { w: 1 }), line([[a[0], b[1]], [b[0], a[1]]], s, { w: 1 }))
      break
    }
    case 'avwap': {
      const v = anchoredVwap(m.bars, d.points[0].t)
      if (!v) break
      const i0 = Math.max(0, Math.floor(m.idx(m.tAt(0))) - v.start - 1)
      const i1 = Math.min(v.vwap.length - 1, Math.ceil(m.idx(m.tAt(m.w))) - v.start + 1)
      const curve = (k: number) => {
        const pts: XY[] = []
        for (let i = i0; i <= i1; i++) pts.push([m.x(m.bars[v.start + i].t), m.y(v.vwap[i] + k * v.dev[i])])
        return pts
      }
      if (i1 > i0) {
        out.push(line(curve(0), s))
        for (let k = 1; k <= (s.bands ?? 0); k++) {
          out.push(line(curve(k), s, { w: 1, dash: 'dashed' }), line(curve(-k), s, { w: 1, dash: 'dashed' }))
        }
      }
      break
    }
    case 'vprange': {
      const [a, b] = d.points[0].t <= d.points[1].t ? d.points : [d.points[1], d.points[0]]
      const from = lowerBound(m.bars, a.t)
      const to = Math.min(m.bars.length, lowerBound(m.bars, b.t) + 1)
      const x0 = m.x(a.t)
      const x1 = m.x(b.t)
      out.push(line([[x0, m.top], [x0, bottom]], s, { w: 1, dash: 'dashed' }), line([[x1, m.top], [x1, bottom]], s, { w: 1, dash: 'dashed' }))
      const vp = to > from ? volumeProfile(m.bars, from, to, s.rows ?? 24, 70) : null
      if (!vp) break
      const wide = (x1 - x0) * 0.7
      vp.rows.forEach((r, i) => {
        const y0 = m.y(r.hi)
        const y1 = Math.max(y0 + 1, m.y(r.lo) - 1)
        const inVa = i >= vp.val && i <= vp.vah
        const wu = (wide * r.up) / vp.max
        const wd = (wide * r.down) / vp.max
        const box = (x: number, w: number, c: string): Prim => ({
          k: 'poly', closed: true, fill: alpha(c, inVa ? 0.55 : 0.25), pts: [[x, y0], [x + w, y0], [x + w, y1], [x, y1]],
        })
        out.push(box(x0, wu, GOOD), box(x0 + wu, wd, BAD))
      })
      const poc = m.y((vp.rows[vp.poc].lo + vp.rows[vp.poc].hi) / 2)
      out.push(line([[x0, poc], [x1, poc]], s, { color: '#ff9800', w: 1.5 }))
      break
    }
    case 'range': {
      const up = d.points[1].p >= d.points[0].p
      const col = up ? '#3987e5' : BAD
      const [a, b] = P
      out.push({ k: 'poly', closed: true, fill: alpha(col, 0.14), pts: [a, [b[0], a[1]], b, [a[0], b[1]]] })
      const cx = (a[0] + b[0]) / 2
      const cy = (a[1] + b[1]) / 2
      out.push({ k: 'poly', pts: [[cx, a[1]], [cx, b[1]]], color: col, w: 1.2, dash: 'solid', arrow: 'end' })
      out.push({ k: 'poly', pts: [[a[0], cy], [b[0], cy]], color: col, w: 1.2, dash: 'solid', arrow: 'end' })
      const lines = statsLines(d.points[0], d.points[1], m)
      const y0 = up ? Math.min(a[1], b[1]) - 10 - 15 * (lines.length - 1) : Math.max(a[1], b[1]) + 14
      lines.forEach((t, i) => out.push(label(cx, y0 + i * 15, t, '#ffffff', 11, 'center', 'middle', col)))
      break
    }
    case 'long': case 'short': {
      const [e, tp, sl] = d.points
      const x0 = Math.min(P[0][0], P[3][0])
      const x1 = Math.max(P[0][0], P[3][0], x0 + 4)
      const box = (y: number, c: string) => out.push({ k: 'poly', closed: true, fill: alpha(c, 0.18), pts: [[x0, P[0][1]], [x1, P[0][1]], [x1, y], [x0, y]] })
      box(P[1][1], GOOD)
      box(P[2][1], BAD)
      out.push({ k: 'poly', pts: [[x0, P[0][1]], [x1, P[0][1]]], color: '#c3c2b7', w: 1, dash: 'solid' })
      const pos = positionOf(d)
      const cx = (x0 + x1) / 2
      const pct = (v: number) => (e.p ? `${Math.abs((v / e.p - 1) * 100).toFixed(2)}%` : '')
      const above = (y: number) => y < P[0][1]
      const tag = (y: number, text: string, c: string) =>
        out.push(label(cx, y + (above(y) ? -10 : 10), text, '#ffffff', 11, 'center', 'middle', c))
      tag(P[1][1], `Target ${fmtDec(tp.p, m.decimals)} (${pct(tp.p)})  +${fmtShort(pos.win)}`, GOOD)
      tag(P[2][1], `Stop ${fmtDec(sl.p, m.decimals)} (${pct(sl.p)})  −${fmtShort(pos.money)}`, BAD)
      out.push(label(cx, P[0][1], `${fmtDec(e.p, m.decimals)}  Qty ${pos.qty.toPrecision(4)}  R/R ${pos.ratio.toFixed(2)}`, '#ffffff', 11, 'center', 'middle', '#50535e'))
      break
    }
    case 'text':
      s.text.split('\n').forEach((t, i) => out.push(label(P[0][0], P[0][1] + i * s.fontSize * 1.3, t, s.color, s.fontSize, 'left', 'middle', s.fill || undefined)))
      break
    case 'callout': {
      out.push(line([P[0], P[1]], s, { w: 1.2 }))
      s.text.split('\n').forEach((t, i) => out.push(label(P[1][0], P[1][1] + i * s.fontSize * 1.5, t, '#ffffff', s.fontSize, 'center', 'middle', s.fill || s.color)))
      break
    }
    case 'arrow_up': case 'arrow_down': {
      const k = d.kind === 'arrow_up' ? 1 : -1
      const [x, y] = P[0]
      out.push({
        k: 'poly', closed: true, fill: s.color,
        pts: [[x, y], [x + 8, y + 9 * k], [x + 3.5, y + 9 * k], [x + 3.5, y + 20 * k], [x - 3.5, y + 20 * k], [x - 3.5, y + 9 * k], [x - 8, y + 9 * k]],
      })
      if (s.text) out.push(label(x, y + 30 * k, s.text, s.color, s.fontSize, 'center'))
      break
    }
  }
  return out
}

function channelOffset(P: XY[]): number {
  const [a, b, c] = P
  const dx = b[0] - a[0]
  const on = Math.abs(dx) < 1e-6 ? a[1] : a[1] + ((b[1] - a[1]) * (c[0] - a[0])) / dx
  return c[1] - on
}

/** Labels a drawing puts on the price axis. */
export function axisPrices(d: Drawing): number[] {
  switch (d.kind) {
    case 'hline': case 'hray': return [d.points[0].p]
    case 'long': case 'short': return d.points.slice(0, 3).map((p) => p.p)
    default: return []
  }
}

// ----------------------------------------------------------------- handles

export function handlesOf(d: Drawing, m: Mapper): Handle[] {
  const at = (i: number): Handle => ({
    x: m.x(d.points[i].t),
    y: m.y(d.points[i].p),
    move: (pts, to) => pts.map((p, k) => (k === i ? to : p)),
  })
  switch (d.kind) {
    case 'brush': return []
    case 'rect': case 'gann_box': case 'ellipse': {
      // corners and edges: which of the two points gives the time and the price
      const [a, b] = d.points
      const x = [m.x(a.t), m.x(b.t)]
      const y = [m.y(a.p), m.y(b.p)]
      const mk = (ti: number, pi: number): Handle => ({
        x: ti < 0 ? (x[0] + x[1]) / 2 : x[ti],
        y: pi < 0 ? (y[0] + y[1]) / 2 : y[pi],
        cursor: ti < 0 ? 'ns-resize' : pi < 0 ? 'ew-resize' : undefined,
        move: (pts, to) => pts.map((p, k) => ({ t: k === ti ? to.t : p.t, p: k === pi ? to.p : p.p })),
      })
      return [mk(0, 0), mk(1, 1), mk(0, 1), mk(1, 0), mk(-1, 0), mk(-1, 1), mk(0, -1), mk(1, -1)]
    }
    case 'long': case 'short': {
      const [e, tp, sl, end] = d.points
      const x0 = m.x(e.t)
      const x1 = m.x(end.t)
      const side = d.kind === 'long' ? 1 : -1
      const keep = (p: number, s: number) => (s > 0 ? Math.max(p, e.p) : Math.min(p, e.p))
      return [
        { x: x0, y: m.y(tp.p), cursor: 'ns-resize', move: (pts, to) => pts.map((p, i) => (i === 1 ? { t: p.t, p: keep(to.p, side) } : p)) },
        { x: x0, y: m.y(sl.p), cursor: 'ns-resize', move: (pts, to) => pts.map((p, i) => (i === 2 ? { t: p.t, p: keep(to.p, -side) } : p)) },
        { x: x0, y: m.y(e.p), cursor: 'ew-resize', move: (pts, to) => pts.map((p, i) => (i < 3 ? { t: to.t, p: p.p } : p)) },
        { x: x1, y: m.y(e.p), cursor: 'ew-resize', move: (pts, to) => pts.map((p, i) => (i === 3 ? { t: to.t, p: p.p } : p)) },
        {
          x: (x0 + x1) / 2, y: m.y(e.p), cursor: 'ns-resize',
          move: (pts, to) => {
            const lo = Math.min(tp.p, sl.p)
            const hi = Math.max(tp.p, sl.p)
            const p = Math.max(lo, Math.min(hi, to.p))
            return pts.map((q, i) => (i === 0 || i === 3 ? { t: q.t, p } : q))
          },
        },
      ]
    }
    case 'avwap': {
      const v = anchoredVwap(m.bars, d.points[0].t)
      const p = v ? v.vwap[0] : d.points[0].p
      return [{ x: m.x(d.points[0].t), y: m.y(p), cursor: 'ew-resize', move: (_, to) => [to] }]
    }
    case 'vprange':
      return [0, 1].map((i) => ({ ...at(i), y: m.top + m.h / 2, cursor: 'ew-resize' }))
    case 'hline':
      return [{ ...at(0), x: m.w / 2, cursor: 'ns-resize' }]
    case 'vline':
      return [{ ...at(0), y: m.top + m.h / 2, cursor: 'ew-resize' }]
    default:
      return d.points.map((_, i) => at(i))
  }
}

/** The whole drawing moved by so many bars and pixels. */
export function moveBy(points: Point[], bars: number, dy: number, m: Mapper): Point[] {
  return points.map((p) => ({ t: m.tOfIdx(m.idx(p.t) + bars), p: m.pAt(m.y(p.p) + dy) }))
}

// ------------------------------------------------------------ hit testing

export function distToSegment(x: number, y: number, a: XY, b: XY): number {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const l2 = dx * dx + dy * dy
  const t = l2 ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / l2)) : 0
  return Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy)
}

function inPolygon(x: number, y: number, pts: XY[]): boolean {
  let inside = false
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i]
    const [xj, yj] = pts[j]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

const NEAR = 6

export function hitsPrims(prims: Prim[], x: number, y: number): boolean {
  for (const p of prims) {
    if (p.k === 'poly') {
      const n = p.pts.length
      if (p.color) {
        for (let i = 1; i < n; i++) if (distToSegment(x, y, p.pts[i - 1], p.pts[i]) <= NEAR) return true
        if (p.closed && n > 2 && distToSegment(x, y, p.pts[n - 1], p.pts[0]) <= NEAR) return true
      }
      if (p.fill && p.closed && inPolygon(x, y, p.pts)) return true
    } else if (p.k === 'ellipse') {
      if (p.rx < 1 || p.ry < 1) continue
      const r = Math.hypot((x - p.cx) / p.rx, (y - p.cy) / p.ry)
      if (Math.abs(r - 1) * Math.min(p.rx, p.ry) <= NEAR || (p.fill && r < 1)) return true
    } else if (!p.ghost) {
      const w = p.text.length * p.size * 0.6
      const x0 = p.align === 'left' ? p.x : p.align === 'right' ? p.x - w : p.x - w / 2
      if (x >= x0 - 4 && x <= x0 + w + 4 && Math.abs(y - p.y) <= p.size * 0.8) return true
    }
  }
  return false
}

/** What a drawing says when the pointer rests on it. */
export function drawingTitle(d: Drawing, m: Mapper): string {
  const name = toolOf(d.kind)?.label ?? d.kind
  if (d.kind === 'vline') return `${name} · ${fmtDateTime(d.points[0].t, m.tz)}`
  if (d.kind === 'hline' || d.kind === 'hray') return `${name} · ${fmtDec(d.points[0].p, m.decimals)}`
  return d.style.text ? `${name} · ${d.style.text.split('\n')[0]}` : name
}
