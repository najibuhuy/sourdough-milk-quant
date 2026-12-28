import type {
  Color, FillSeries, LineStyle, PineBox, PineDrawings, PineLabel, PineTable, PlotDef, PlotSeries, ShapeSeries,
} from '../pine/types'
import type { Prim, XY } from './drawings'
import type { VolumeProfile } from './transforms'
import type { Bar, ChartType } from './types'
import { alpha, fmtShort } from './util'

/** Painting on the chart's canvas. Nothing here keeps state. */

type Ctx = CanvasRenderingContext2D

export const FONT = "'JetBrains Mono', ui-monospace, Menlo, monospace"
export const SANS = "'IBM Plex Sans', system-ui, sans-serif"

export interface Look {
  bg: string
  grid: string
  text: string
  muted: string
  border: string
  up: string
  down: string
  accent: string
  warn: string
  tag: string
  tagText: string
}

/** Where bars and values are, in px, for the pane being painted. */
export interface Frame {
  bars: Bar[]
  from: number
  to: number
  barW: number
  w: number
  top: number
  h: number
  x: (i: number) => number
  y: (v: number) => number
}

const DASH: Record<LineStyle, number[]> = { solid: [], dashed: [6, 4], dotted: [1.5, 3] }

/** Half-pixel aligned, so that a 1px line is one pixel. */
const crisp = (v: number) => Math.round(v) + 0.5

export function setLine(c: Ctx, color: string, width: number, dash: LineStyle = 'solid') {
  c.strokeStyle = color
  c.lineWidth = width
  c.setLineDash(DASH[dash])
}

export function seg(c: Ctx, x0: number, y0: number, x1: number, y1: number) {
  c.beginPath()
  c.moveTo(x0, y0)
  c.lineTo(x1, y1)
  c.stroke()
}

export function hline(c: Ctx, y: number, x0: number, x1: number, color: string, width = 1, dash: LineStyle = 'solid') {
  setLine(c, color, width, dash)
  const yy = width <= 1 ? crisp(y) : y
  seg(c, x0, yy, x1, yy)
}

function arrowHead(c: Ctx, a: XY, b: XY, size: number) {
  const ang = Math.atan2(b[1] - a[1], b[0] - a[0])
  c.setLineDash([])
  c.beginPath()
  c.moveTo(b[0] - size * Math.cos(ang - 0.45), b[1] - size * Math.sin(ang - 0.45))
  c.lineTo(b[0], b[1])
  c.lineTo(b[0] - size * Math.cos(ang + 0.45), b[1] - size * Math.sin(ang + 0.45))
  c.stroke()
}

export function paintPrims(c: Ctx, prims: Prim[], lit = false) {
  for (const p of prims) {
    if (p.k === 'poly') {
      if (p.pts.length < 2) continue
      c.beginPath()
      c.moveTo(p.pts[0][0], p.pts[0][1])
      for (let i = 1; i < p.pts.length; i++) c.lineTo(p.pts[i][0], p.pts[i][1])
      if (p.closed) c.closePath()
      if (p.fill) {
        c.fillStyle = p.fill
        c.fill()
      }
      if (p.color) {
        c.lineJoin = 'round'
        setLine(c, p.color, (p.w ?? 1) + (lit ? 0.6 : 0), p.dash)
        c.stroke()
        const n = p.pts.length
        if (p.arrow && n > 1) {
          arrowHead(c, p.pts[n - 2], p.pts[n - 1], 5 + (p.w ?? 1) * 2)
          if (p.arrow === 'both') arrowHead(c, p.pts[1], p.pts[0], 5 + (p.w ?? 1) * 2)
        }
      }
    } else if (p.k === 'ellipse') {
      c.beginPath()
      c.ellipse(p.cx, p.cy, p.rx, p.ry, 0, 0, Math.PI * 2)
      if (p.fill) {
        c.fillStyle = p.fill
        c.fill()
      }
      setLine(c, p.color, p.w, p.dash)
      c.stroke()
    } else {
      text(c, p.text, p.x, p.y, p.color, p.size, p.align, p.base, p.bg)
    }
  }
  c.setLineDash([])
}

export function text(
  c: Ctx, s: string, x: number, y: number, color: string, size = 11,
  align: CanvasTextAlign = 'left', base: CanvasTextBaseline = 'middle', bg?: string, font = SANS,
) {
  c.font = `${size}px ${font}`
  c.textAlign = align
  c.textBaseline = base
  if (bg) {
    const w = c.measureText(s).width
    const x0 = align === 'left' ? x : align === 'right' ? x - w : x - w / 2
    const y0 = base === 'top' ? y : base === 'bottom' ? y - size : y - size / 2
    c.fillStyle = bg
    round(c, x0 - 5, y0 - 3, w + 10, size + 6, 3)
    c.fill()
  }
  c.fillStyle = color
  c.fillText(s, x, y)
}

export function round(c: Ctx, x: number, y: number, w: number, h: number, r: number) {
  c.beginPath()
  c.roundRect(x, y, w, h, Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2))
}

// ----------------------------------------------------------------- candles

export function paintCandles(
  c: Ctx, f: Frame, type: ChartType, look: Look, colors?: Color[], baseline?: number,
) {
  const { bars, from, to, barW, x, y } = f
  if (type === 'line' || type === 'area' || type === 'baseline') {
    paintCloseLine(c, f, type, look, baseline ?? 0)
    return
  }
  const body = Math.max(1, Math.round(barW * 0.72))
  const half = body / 2
  c.setLineDash([])
  for (let i = from; i < to; i++) {
    const b = bars[i]
    const up = b.c >= b.o
    const col = colors?.[i] ?? (up ? look.up : look.down)
    if (!col) continue
    const cx = x(i)
    const yo = y(b.o)
    const yc = y(b.c)
    const top = Math.min(yo, yc)
    const hgt = Math.max(1, Math.abs(yc - yo))
    c.fillStyle = col
    if (barW < 2.5) {
      // too narrow for a body: a stroke from high to low
      c.fillRect(cx - Math.max(0.5, barW * 0.35), y(b.h), Math.max(1, barW * 0.7), Math.max(1, y(b.l) - y(b.h)))
      continue
    }
    const wx = Math.round(cx) - 0.5
    if (type === 'bars') {
      const w = Math.max(1, Math.min(3, barW / 6))
      c.fillRect(wx, y(b.h), w, Math.max(1, y(b.l) - y(b.h)))
      c.fillRect(wx - half, yo - w / 2, half, w)
      c.fillRect(wx, yc - w / 2, half + w, w)
      continue
    }
    if (type !== 'renko') {
      const hy = y(b.h)
      const ly = y(b.l)
      c.fillRect(wx, hy, 1, Math.max(0, top - hy))
      c.fillRect(wx, top + hgt, 1, Math.max(0, ly - top - hgt))
    }
    const bx = Math.round(cx - half)
    if (type === 'hollow' && up && body > 3) {
      c.strokeStyle = col
      c.lineWidth = 1
      c.strokeRect(bx + 0.5, top + 0.5, body - 1, Math.max(1, hgt - 1))
    } else {
      c.fillRect(bx, top, body, hgt)
    }
  }
}

function paintCloseLine(c: Ctx, f: Frame, type: ChartType, look: Look, baseline: number) {
  const { bars, from, to, x, y } = f
  if (to - from < 1) return
  const path = () => {
    c.beginPath()
    for (let i = from; i < to; i++) {
      if (i === from) c.moveTo(x(i), y(bars[i].c))
      else c.lineTo(x(i), y(bars[i].c))
    }
  }
  const under = (to_: number) => {
    path()
    c.lineTo(x(to - 1), to_)
    c.lineTo(x(from), to_)
    c.closePath()
  }
  c.lineJoin = 'round'
  if (type === 'baseline') {
    const by = y(baseline)
    for (const [above, col] of [[true, look.up], [false, look.down]] as const) {
      c.save()
      c.beginPath()
      if (above) c.rect(0, f.top, f.w, Math.max(0, by - f.top))
      else c.rect(0, by, f.w, Math.max(0, f.top + f.h - by))
      c.clip()
      under(by)
      c.fillStyle = alpha(col, 0.15)
      c.fill()
      path()
      setLine(c, col, 1.8)
      c.stroke()
      c.restore()
    }
    hline(c, by, 0, f.w, look.muted, 1, 'dashed')
    return
  }
  if (type === 'area') {
    const g = c.createLinearGradient(0, f.top, 0, f.top + f.h)
    g.addColorStop(0, alpha(look.accent, 0.35))
    g.addColorStop(1, alpha(look.accent, 0.02))
    under(f.top + f.h)
    c.fillStyle = g
    c.fill()
  }
  path()
  setLine(c, look.accent, 1.8)
  c.stroke()
}

// ------------------------------------------------------------------- plots

/** A plot's own settings on the chart, over the script's. */
export interface PlotLook {
  color?: string
  width?: number
  dash?: LineStyle
}

/** What to say when the pointer is in a part of the chart. */
export interface Tip {
  x0: number
  y0: number
  x1: number
  y1: number
  text: string
}
export const tipAt = (x: number, y: number, r: number, words: string): Tip => ({ x0: x - r - 3, y0: y - r - 3, x1: x + r + 3, y1: y + r + 3, text: words })

export function paintPlot(c: Ctx, f: Frame, def: PlotDef, s: PlotSeries, own: PlotLook) {
  const { from, to, barW, x, y } = f
  const { values, colors } = s
  const width = own.width ?? def.width
  const off = def.offset
  const colorAt = (i: number): Color => own.color ?? (colors ? colors[i] : def.color)
  const i0 = Math.max(0, from - off - 1)
  const i1 = Math.min(values.length, to - off + 1)
  if (i1 <= i0) return

  switch (def.style) {
    case 'histogram': case 'columns': {
      const zero = y(def.histbase)
      const w = def.style === 'columns' ? Math.max(1, barW * 0.72) : Math.max(1, Math.min(width, barW))
      for (let i = i0; i < i1; i++) {
        const v = values[i]
        const col = colorAt(i)
        if (Number.isNaN(v) || !col) continue
        const yy = y(v)
        c.fillStyle = col
        c.fillRect(x(i + off) - w / 2, Math.min(yy, zero), w, Math.max(1, Math.abs(zero - yy)))
      }
      return
    }
    case 'circles': case 'cross': {
      const r = Math.max(1.5, width)
      for (let i = i0; i < i1; i++) {
        const v = values[i]
        const col = colorAt(i)
        if (Number.isNaN(v) || !col) continue
        const cx = x(i + off)
        const cy = y(v)
        if (def.style === 'circles') {
          c.fillStyle = col
          c.beginPath()
          c.arc(cx, cy, r, 0, 7)
          c.fill()
        } else {
          setLine(c, col, 1.2)
          seg(c, cx - r - 1, cy, cx + r + 1, cy)
          seg(c, cx, cy - r - 1, cx, cy + r + 1)
        }
      }
      return
    }
  }

  const step = def.style === 'stepline' || def.style === 'stepline_diamond'
  // 'line' joins over a gap, the br styles leave it open
  const breaks = def.style === 'linebr' || def.style === 'areabr'
  if (def.style === 'area' || def.style === 'areabr') {
    const zero = y(def.histbase)
    let open = -1
    c.beginPath()
    for (let i = i0; i <= i1; i++) {
      const v = i < i1 ? values[i] : NaN
      if (Number.isNaN(v)) {
        if (open >= 0) {
          c.lineTo(x(i - 1 + off), zero)
          c.lineTo(x(open + off), zero)
          c.closePath()
          open = -1
        }
        continue
      }
      if (open < 0) {
        open = i
        c.moveTo(x(i + off), y(v))
      } else c.lineTo(x(i + off), y(v))
    }
    const col = colorAt(i1 - 1) ?? def.color
    if (col) {
      c.fillStyle = alpha(col, 0.25)
      c.fill()
    }
  }

  // one stroke for each run of the same colour
  c.lineJoin = 'round'
  let cur: Color = null
  let drawing = false
  let px = 0
  let py = 0
  let have = false
  const flush = () => {
    if (drawing) c.stroke()
    drawing = false
  }
  for (let i = i0; i < i1; i++) {
    const v = values[i]
    if (Number.isNaN(v) || v === undefined) {
      if (breaks) {
        flush()
        have = false
      }
      continue
    }
    const nx = x(i + off)
    const ny = y(v)
    if (have) {
      const col = colorAt(i)
      if (col !== cur || !drawing) {
        flush()
        cur = col
        if (col) {
          setLine(c, col, width, own.dash ?? 'solid')
          c.beginPath()
          c.moveTo(px, py)
          drawing = true
        }
      }
      if (drawing) {
        if (step) c.lineTo(nx, py)
        c.lineTo(nx, ny)
      }
    }
    if (def.style === 'stepline_diamond' && (!have || ny !== py)) {
      const col = colorAt(i)
      if (col) {
        flush()
        c.fillStyle = col
        mark(c, 'diamond', nx, ny, 3.5)
      }
    }
    px = nx
    py = ny
    have = true
  }
  flush()
  c.setLineDash([])
}

/** The script's colour, or the user's in its place; where the script has none
 *  there is none. */
const inkOf = (script: Color | undefined, own: string | undefined): Color => (script ? (own ?? script) : null)

/** The space between two lines (plots or hlines, given as value getters).
 *  `shift` is how many bars to the right they are drawn, and their colours;
 *  null is between levels: as it is now, at any bar. */
export function paintFill(
  c: Ctx, f: Frame, fill: FillSeries,
  a: (i: number) => number, b: (i: number) => number, shift: number | null = 0, own?: string,
) {
  const { from, to, x, y } = f
  const has = (i: number) => !Number.isNaN(a(i)) && !Number.isNaN(b(i))
  const g = fill.gradient
  if (g) {
    // what lies between two bars has the colours of the second; a run of bars
    // with the same ones at the same values is one shape
    const at = (i: number) => {
      const [k, va, vb] = [shift === null ? g.top.length - 1 : i - shift, a(i), b(i)]
      const given = !Number.isNaN(g.top[k] ?? NaN) && !Number.isNaN(g.bottom[k] ?? NaN)
      return {
        top: given ? g.top[k] : Math.max(va, vb), bottom: given ? g.bottom[k] : Math.min(va, vb),
        hi: inkOf(g.topColor[k], own), lo: inkOf(g.bottomColor[k], own),
      }
    }
    for (let i = from - 1; i < to; ) {
      if (!has(i) || !has(i + 1)) {
        i++
        continue
      }
      const s = at(i + 1)
      let j = i + 1
      for (; j < to && has(j + 1); j++) {
        const t = at(j + 1)
        if (t.top !== s.top || t.bottom !== s.bottom || t.hi !== s.hi || t.lo !== s.lo) break
      }
      const [y0, y1] = [y(s.top), y(s.bottom)]
      if ((s.hi || s.lo) && Math.abs(y1 - y0) > 0.01) {
        // nothing is drawn beyond the gradient's two values
        c.save()
        c.beginPath()
        c.rect(x(i), Math.min(y0, y1), x(j) - x(i), Math.abs(y1 - y0))
        c.clip()
        c.beginPath()
        for (let k = i; k <= j; k++) c.lineTo(x(k), y(a(k)))
        for (let k = j; k >= i; k--) c.lineTo(x(k), y(b(k)))
        c.closePath()
        const grad = c.createLinearGradient(0, y0, 0, y1)
        // no colour is the other one seen through, not black
        grad.addColorStop(0, s.hi ?? alpha(s.lo as string, 0))
        grad.addColorStop(1, s.lo ?? alpha(s.hi as string, 0))
        c.fillStyle = grad
        c.fill()
        c.restore()
      }
      i = j
    }
    return
  }
  let start = -1
  let col: Color = null
  const close = (end: number) => {
    if (start < 0 || !col || end <= start) return
    c.beginPath()
    for (let i = start; i <= end; i++) c.lineTo(x(i), y(a(i)))
    for (let i = end; i >= start; i--) c.lineTo(x(i), y(b(i)))
    c.closePath()
    c.fillStyle = col
    c.fill()
  }
  for (let i = from - 1; i <= to; i++) {
    const now = inkOf(fill.colors && shift !== null ? fill.colors[i - shift] : fill.color, own)
    if (!has(i)) {
      close(i - 1)
      start = -1
      continue
    }
    if (start < 0) {
      start = i
      col = now
    } else if (now !== col) {
      close(i)
      start = i
      col = now
    }
  }
  close(to)
}

// ------------------------------------------------------------------- marks

const MARK_SIZE: Record<string, number> = { auto: 5, tiny: 3.5, small: 5, normal: 7, large: 10, huge: 14 }
const TEXT_SIZE: Record<string, number> = { auto: 11, tiny: 9, small: 10, normal: 12, large: 16, huge: 22 }

export const textSize = (s: number | string) => (typeof s === 'number' ? s : (TEXT_SIZE[s] ?? 11))

export function mark(c: Ctx, shape: string, x: number, y: number, r: number) {
  c.beginPath()
  switch (shape) {
    case 'triangleup':
      c.moveTo(x, y - r); c.lineTo(x + r, y + r * 0.8); c.lineTo(x - r, y + r * 0.8)
      break
    case 'triangledown':
      c.moveTo(x, y + r); c.lineTo(x + r, y - r * 0.8); c.lineTo(x - r, y - r * 0.8)
      break
    case 'arrowup':
      c.moveTo(x, y - r * 1.2); c.lineTo(x + r, y); c.lineTo(x + r * 0.35, y); c.lineTo(x + r * 0.35, y + r * 1.2)
      c.lineTo(x - r * 0.35, y + r * 1.2); c.lineTo(x - r * 0.35, y); c.lineTo(x - r, y)
      break
    case 'arrowdown':
      c.moveTo(x, y + r * 1.2); c.lineTo(x + r, y); c.lineTo(x + r * 0.35, y); c.lineTo(x + r * 0.35, y - r * 1.2)
      c.lineTo(x - r * 0.35, y - r * 1.2); c.lineTo(x - r * 0.35, y); c.lineTo(x - r, y)
      break
    case 'diamond':
      c.moveTo(x, y - r); c.lineTo(x + r, y); c.lineTo(x, y + r); c.lineTo(x - r, y)
      break
    case 'square':
      c.rect(x - r * 0.8, y - r * 0.8, r * 1.6, r * 1.6)
      break
    case 'flag':
      c.moveTo(x - r * 0.6, y - r); c.lineTo(x + r, y - r * 0.4); c.lineTo(x - r * 0.6, y + r * 0.1)
      c.lineTo(x - r * 0.6, y + r); c.lineTo(x - r * 0.8, y + r); c.lineTo(x - r * 0.8, y - r)
      break
    case 'cross': {
      const w = r * 0.3
      c.rect(x - w, y - r, w * 2, r * 2); c.rect(x - r, y - w, r * 2, w * 2)
      break
    }
    case 'xcross': {
      const w = r * 0.3
      c.moveTo(x - r, y - r + w); c.lineTo(x - r + w, y - r); c.lineTo(x, y - w); c.lineTo(x + r - w, y - r)
      c.lineTo(x + r, y - r + w); c.lineTo(x + w, y); c.lineTo(x + r, y + r - w); c.lineTo(x + r - w, y + r)
      c.lineTo(x, y + w); c.lineTo(x - r + w, y + r); c.lineTo(x - r, y + r - w); c.lineTo(x - w, y)
      break
    }
    default:
      c.arc(x, y, r, 0, 7)
  }
  c.closePath()
  c.fill()
}

export function paintShapes(c: Ctx, f: Frame, s: ShapeSeries, own?: string) {
  const r = MARK_SIZE[s.size] ?? 5
  // plotarrow's arrows are as long as their value is beside the largest
  const peak = s.kind === 'arrow' ? Math.max(1e-12, ...s.marks.map((m) => Math.abs(m.value))) : 1
  for (const m of s.marks) {
    const i = m.bar + s.offset
    if (i < f.from - 1 || i > f.to) continue
    const b = f.bars[Math.min(f.bars.length - 1, Math.max(0, i))]
    const col = inkOf(m.color, own)
    const cx = f.x(i)
    if (s.kind === 'arrow') {
      const up = m.value > 0
      const len = 6 + (22 * Math.abs(m.value)) / peak
      const y0 = up ? f.y(b.l) + 6 : f.y(b.h) - 6
      const y1 = up ? y0 + len : y0 - len
      if (!col) continue
      setLine(c, col, 2)
      seg(c, cx, y1, cx, y0)
      c.fillStyle = col
      mark(c, up ? 'triangleup' : 'triangledown', cx, y0, 5)
      continue
    }
    let cy: number
    let dir = 1 // which way text goes: down (1) or up (-1)
    switch (s.location) {
      case 'abovebar': cy = f.y(b.h) - r - 5; dir = -1; break
      case 'belowbar': cy = f.y(b.l) + r + 5; break
      case 'top': cy = f.top + r + 4; break
      case 'bottom': cy = f.top + f.h - r - 4; dir = -1; break
      default: cy = f.y(m.value)
    }
    const boxed = s.shape === 'labelup' || s.shape === 'labeldown'
    if (boxed) {
      labelBox(c, cx, s.shape === 'labelup' ? cy - r : cy + r, s.text || ' ', s.shape === 'labelup' ? 'up' : 'down', col, m.textColor ?? '#ffffff', textSize(s.size))
      continue
    }
    if (s.kind === 'char') {
      if (col) text(c, s.shape, cx, cy, col, textSize(s.size) + 2, 'center')
    } else if (col) {
      c.fillStyle = col
      mark(c, s.shape, cx, cy, r)
    }
    if (s.text) {
      const tc = m.textColor ?? col
      if (tc) s.text.split('\n').forEach((t, k) => text(c, t, cx, cy + dir * (r + 8 + 11 * k), tc, 10, 'center'))
    }
  }
}

/** A text box with a pointer: `side` is where the pointer is. Returns where the
 *  box lies: left, top, width, height. */
function labelBox(
  c: Ctx, x: number, y: number, s: string, side: 'up' | 'down' | 'left' | 'right' | 'center',
  bg: Color, fg: Color, size: number, align: 'left' | 'center' | 'right' = 'center',
): [number, number, number, number] {
  const rows = s.split('\n')
  c.font = `${size}px ${SANS}`
  const w = Math.max(6, ...rows.map((r) => c.measureText(r).width)) + 10
  const h = rows.length * size * 1.25 + 6
  // 'up' has its pointer up, so the box is under the anchor
  let x0 = x - w / 2
  let y0 = y - h / 2
  const p = 5
  if (side === 'up') y0 = y + p
  else if (side === 'down') y0 = y - h - p
  else if (side === 'left') x0 = x + p
  else if (side === 'right') x0 = x - w - p
  if (bg) {
    c.fillStyle = bg
    round(c, x0, y0, w, h, 3)
    c.fill()
    c.beginPath()
    if (side === 'up') { c.moveTo(x, y); c.lineTo(x + p, y + p + 0.5); c.lineTo(x - p, y + p + 0.5) }
    else if (side === 'down') { c.moveTo(x, y); c.lineTo(x + p, y - p - 0.5); c.lineTo(x - p, y - p - 0.5) }
    else if (side === 'left') { c.moveTo(x, y); c.lineTo(x + p + 0.5, y - p); c.lineTo(x + p + 0.5, y + p) }
    else if (side === 'right') { c.moveTo(x, y); c.lineTo(x - p - 0.5, y - p); c.lineTo(x - p - 0.5, y + p) }
    c.fill()
  }
  const tx = align === 'left' ? x0 + 5 : align === 'right' ? x0 + w - 5 : x0 + w / 2
  if (fg) rows.forEach((r, k) => text(c, r, tx, y0 + 3 + size * 1.25 * (k + 0.5), fg, size, align))
  return [x0, y0, w, h]
}

function paintLabel(c: Ctx, f: Frame, l: PineLabel, own?: string, tips: Tip[] = []) {
  const bar = f.bars[Math.min(f.bars.length - 1, Math.max(0, Math.round(l.x)))]
  const x = f.x(l.x)
  const y = l.yloc === 'abovebar' ? f.y(bar.h) - 4 : l.yloc === 'belowbar' ? f.y(bar.l) + 4 : f.y(l.y)
  if (x < -300 || x > f.w + 300 || Number.isNaN(y)) return
  const size = textSize(l.size)
  const kind = l.style.replace(/^(label\.)?style_/, '')
  const bg = inkOf(l.color, own)
  const m = /^label_(.+)$/.exec(kind)
  if (m || kind === 'none' || kind === 'text_outline') {
    const where = m?.[1] ?? 'center'
    const side = where.startsWith('up') ? 'up'
      : where.startsWith('down') ? 'down'
        : where.startsWith('lower') ? 'down'
          : where.startsWith('upper') ? 'up'
            : where === 'left' ? 'left' : where === 'right' ? 'right' : 'center'
    if (kind === 'none' && !l.text) return
    const [bx, by, bw, bh] = labelBox(c, x, y, l.text, side, m ? bg : null, l.textColor, size, l.align)
    if (l.tooltip) tips.push({ x0: bx, y0: by, x1: bx + bw, y1: by + bh, text: l.tooltip })
    return
  }
  const r = MARK_SIZE[String(l.size)] ?? 6
  const over = l.yloc === 'abovebar' ? -r : l.yloc === 'belowbar' ? r : 0
  if (bg) {
    c.fillStyle = bg
    mark(c, kind.replace(/_/g, ''), x, y + over, r)
  }
  if (l.tooltip) tips.push(tipAt(x, y + over, r, l.tooltip))
  if (l.text && l.textColor) text(c, l.text, x, y + over + (l.yloc === 'belowbar' ? r + 8 : -r - 8), l.textColor, size, 'center')
}

function paintBox(c: Ctx, f: Frame, b: PineBox, own?: string) {
  let x0 = f.x(Math.min(b.left, b.right))
  let x1 = f.x(Math.max(b.left, b.right))
  if (b.extend === 'left' || b.extend === 'both') x0 = -10
  if (b.extend === 'right' || b.extend === 'both') x1 = f.w + 10
  if (x1 < 0 || x0 > f.w) return
  // a box reaching far off the pane is cut there, or a dashed edge takes forever
  x0 = Math.max(x0, -20)
  x1 = Math.min(x1, f.w + 20)
  const y0 = f.y(Math.max(b.top, b.bottom))
  const y1 = f.y(Math.min(b.top, b.bottom))
  if (b.bg) {
    c.fillStyle = own && b.bg ? alpha(own, 0.2) : b.bg
    c.fillRect(x0, Math.min(y0, y1), x1 - x0, Math.max(1, Math.abs(y1 - y0)))
  }
  if (b.border && b.borderWidth > 0) {
    setLine(c, inkOf(b.border, own) as string, b.borderWidth, b.borderStyle)
    c.strokeRect(x0, Math.min(y0, y1), x1 - x0, Math.abs(y1 - y0))
    c.setLineDash([])
  }
  if (b.text && b.textColor) {
    const size = typeof b.textSize === 'string' && b.textSize === 'auto'
      ? Math.max(8, Math.min(13, Math.abs(y1 - y0) * 0.5)) : textSize(b.textSize)
    const tx = b.halign === 'left' ? x0 + 4 : b.halign === 'right' ? x1 - 4 : (x0 + x1) / 2
    const lines = b.text.split('\n')
    const mid = b.valign === 'top' ? Math.min(y0, y1) + size : b.valign === 'bottom' ? Math.max(y0, y1) - size * lines.length : (y0 + y1) / 2 - ((lines.length - 1) * size) / 2
    lines.forEach((t, i) => text(c, t, tx, mid + i * size * 1.2, b.textColor as string, size, b.halign))
  }
}

/** Lines, labels, boxes, fills and polylines a script made. */
export function paintPineDrawings(c: Ctx, f: Frame, d: PineDrawings, off: Set<string>, own: Record<string, string>, tips: Tip[] = []) {
  if (!off.has('linefills')) {
    for (const lf of d.fills) {
      const col = inkOf(lf.color, own.linefills)
      if (!col) continue
      c.fillStyle = col
      c.beginPath()
      c.moveTo(f.x(lf.a.x1), f.y(lf.a.y1))
      c.lineTo(f.x(lf.a.x2), f.y(lf.a.y2))
      c.lineTo(f.x(lf.b.x2), f.y(lf.b.y2))
      c.lineTo(f.x(lf.b.x1), f.y(lf.b.y1))
      c.closePath()
      c.fill()
    }
  }
  if (!off.has('boxes')) for (const b of d.boxes) paintBox(c, f, b, own.boxes)
  if (!off.has('polylines')) {
    for (const p of d.polylines) {
      if (p.points.length < 2) continue
      const pts = p.points.map((q): XY => [f.x(q.x), f.y(q.y)])
      c.beginPath()
      c.moveTo(pts[0][0], pts[0][1])
      for (let i = 1; i < pts.length; i++) {
        if (p.curved && i < pts.length - 1) {
          c.quadraticCurveTo(pts[i][0], pts[i][1], (pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2)
        } else c.lineTo(pts[i][0], pts[i][1])
      }
      if (p.closed) c.closePath()
      if (p.fill) {
        c.fillStyle = p.fill
        c.fill()
      }
      const col = inkOf(p.color, own.polylines)
      if (col) {
        setLine(c, col, p.width, p.style)
        c.stroke()
        const [z, n] = [pts.length - 1, 6 + p.width]
        if (p.arrow === 'right' || p.arrow === 'both') arrowHead(c, pts[z - 1], pts[z], n)
        if (p.arrow === 'left' || p.arrow === 'both') arrowHead(c, pts[1], pts[0], n)
      }
    }
  }
  if (!off.has('lines')) {
    for (const l of d.lines) {
      const col = inkOf(l.color, own.lines)
      if (!col) continue
      let a: XY = [f.x(l.x1), f.y(l.y1)]
      let b: XY = [f.x(l.x2), f.y(l.y2)]
      if (Number.isNaN(a[1]) || Number.isNaN(b[1])) continue
      const reach = (from: XY, to: XY): XY => {
        const dx = to[0] - from[0]
        if (Math.abs(dx) < 1e-6) return [to[0], to[1] > from[1] ? f.top + f.h : f.top]
        const edge = dx > 0 ? f.w + 10 : -10
        if ((dx > 0 && to[0] > edge) || (dx < 0 && to[0] < edge)) return to
        return [edge, from[1] + ((to[1] - from[1]) * (edge - from[0])) / dx]
      }
      const flip = a[0] > b[0]
      const a0 = a
      const b0 = b
      if (l.extend === 'both' || l.extend === (flip ? 'left' : 'right')) b = reach(a0, b0)
      if (l.extend === 'both' || l.extend === (flip ? 'right' : 'left')) a = reach(b0, a0)
      setLine(c, col, l.width, l.style)
      seg(c, a[0], a[1], b[0], b[1])
      if (l.arrow === 'right' || l.arrow === 'both') arrowHead(c, a, b, 6 + l.width)
      if (l.arrow === 'left' || l.arrow === 'both') arrowHead(c, b, a, 6 + l.width)
    }
    c.setLineDash([])
  }
  if (!off.has('labels')) for (const l of d.labels) paintLabel(c, f, l, own.labels, tips)
}

export function paintTable(c: Ctx, t: PineTable, w: number, top: number, h: number, tips: Tip[] = []) {
  if (t.cells.length === 0) return
  const cols = Math.max(...t.cells.map((x) => x.col + x.colspan))
  const rows = Math.max(...t.cells.map((x) => x.row + x.rowspan))
  const cw = new Array<number>(cols).fill(0)
  const rh = new Array<number>(rows).fill(0)
  for (const x of t.cells) {
    const size = textSize(x.size)
    c.font = `${size}px ${SANS}`
    const lines = x.text.split('\n')
    if (x.colspan === 1) cw[x.col] = Math.max(cw[x.col], ((x.width ?? 0) / 100) * w, ...lines.map((s) => c.measureText(s).width + 12))
    if (x.rowspan === 1) rh[x.row] = Math.max(rh[x.row], ((x.height ?? 0) / 100) * h, lines.length * size * 1.25 + 6)
  }
  const sum = (a: number[], from = 0, to = a.length) => a.slice(from, to).reduce((s, v) => s + v, 0)
  const tw = sum(cw)
  const th = sum(rh)
  const [v, hz] = t.position.split('_')
  const x0 = hz === 'left' ? 8 : hz === 'right' ? w - tw - 8 : (w - tw) / 2
  const y0 = v === 'top' ? top + 8 : v === 'bottom' ? top + h - th - 8 : top + (h - th) / 2
  if (t.bg) {
    c.fillStyle = t.bg
    c.fillRect(x0, y0, tw, th)
  }
  for (const x of t.cells) {
    const cx = x0 + sum(cw, 0, x.col)
    const cy = y0 + sum(rh, 0, x.row)
    const ww = sum(cw, x.col, x.col + x.colspan)
    const hh = sum(rh, x.row, x.row + x.rowspan)
    if (x.tooltip) tips.push({ x0: cx, y0: cy, x1: cx + ww, y1: cy + hh, text: x.tooltip })
    if (x.bg) {
      c.fillStyle = x.bg
      c.fillRect(cx, cy, ww, hh)
    }
    if (t.border && t.borderWidth > 0) {
      setLine(c, t.border, t.borderWidth)
      c.strokeRect(cx, cy, ww, hh)
    }
    if (x.color) {
      const size = textSize(x.size)
      const lines = x.text.split('\n')
      const tx = x.halign === 'left' ? cx + 6 : x.halign === 'right' ? cx + ww - 6 : cx + ww / 2
      const mid = cy + hh / 2 - ((lines.length - 1) * size * 1.25) / 2
      lines.forEach((s, i) => text(c, s, tx, mid + i * size * 1.25, x.color as string, size, x.halign))
    }
  }
  if (t.frame && t.frameWidth > 0) {
    setLine(c, t.frame, t.frameWidth)
    c.strokeRect(x0, y0, tw, th)
  }
}

// ---------------------------------------------------------- profile, footprint

export function paintProfile(
  c: Ctx, f: Frame, vp: VolumeProfile, widthPct: number, showVa: boolean,
  col: { up: string; down: string; poc: string; va: string },
) {
  const wide = (f.w * widthPct) / 100
  vp.rows.forEach((r, i) => {
    const y0 = f.y(r.hi)
    const hgt = Math.max(1, f.y(r.lo) - y0 - 1)
    const inVa = showVa && i >= vp.val && i <= vp.vah
    const wu = (wide * r.up) / vp.max
    const wd = (wide * r.down) / vp.max
    c.fillStyle = alpha(col.up, inVa ? 0.45 : 0.2)
    c.fillRect(f.w - wu, y0, wu, hgt)
    c.fillStyle = alpha(col.down, inVa ? 0.45 : 0.2)
    c.fillRect(f.w - wu - wd, y0, wd, hgt)
  })
  const poc = f.y((vp.rows[vp.poc].lo + vp.rows[vp.poc].hi) / 2)
  hline(c, poc, f.w - wide, f.w, col.poc, 2)
  if (showVa) {
    hline(c, f.y(vp.rows[vp.vah].hi), f.w - wide, f.w, col.va, 1, 'dashed')
    hline(c, f.y(vp.rows[vp.val].lo), f.w - wide, f.w, col.va, 1, 'dashed')
  }
}

export interface FootprintBar {
  t: number
  buy: number
  sell: number
  delta: number
  /** [price (row's low), bought, sold] */
  levels: [number, number, number][]
}

/** Sold × bought by price inside each candle, as far as there is room. */
export function paintFootprint(
  c: Ctx, f: Frame, byTime: Map<number, FootprintBar>, tick: number, ratio: number, look: Look,
) {
  for (let i = f.from; i < f.to; i++) {
    const b = f.bars[i]
    const fp = byTime.get(b.t)
    if (!fp || fp.levels.length === 0) continue
    const cx = f.x(i)
    const w = f.barW * 0.94
    const peak = Math.max(...fp.levels.map((l) => l[1] + l[2]))
    const rowH = Math.max(1, Math.abs(f.y(b.l + tick) - f.y(b.l)))
    const roomy = w > 64 && rowH > 9
    for (const [p, buy, sell] of fp.levels) {
      const y0 = f.y(p + tick)
      const total = buy + sell
      const hot = buy > sell * ratio ? look.up : sell > buy * ratio ? look.down : null
      c.fillStyle = alpha(buy >= sell ? look.up : look.down, 0.08 + (0.5 * total) / peak)
      c.fillRect(cx - w / 2, y0, w, Math.max(1, rowH - 1))
      if (roomy) {
        const yy = y0 + rowH / 2
        const size = Math.min(11, rowH - 1)
        text(c, fmtShort(sell), cx - 4, yy, hot === look.down ? look.down : look.text, size, 'right', 'middle', undefined, FONT)
        text(c, fmtShort(buy), cx + 4, yy, hot === look.up ? look.up : look.text, size, 'left', 'middle', undefined, FONT)
      }
    }
    if (w > 34) {
      text(c, `Δ ${fmtShort(fp.delta)}`, cx, f.y(b.l) + 12, fp.delta >= 0 ? look.up : look.down, 10, 'center', 'middle', undefined, FONT)
    }
  }
}
