import type { Color, InputValue, Runner, RunEnv, RunResult, SecurityNeed } from '../pine/types'
import {
  axisPrices, CANDLES_ONLY, handlesOf, hitsPrims, moveBy, primsOf, startDrawing, toolOf,
  type Handle, type Mapper,
} from './drawings'
import { BookHeat, paintLiqMap, type LiqMap, type Place } from './heat'
import { intervalMs, isIntraday, splitInterval } from './interval'
import type { Recorder } from './live'
import { bigLiqs, bigTrades, barAt, liqPlots, LIVE, microText, obiPlot, spotPerpPlots, spotPerpText, type Bubble } from './liveplots'
import { UNDER } from './native'
import { placed, type Placed } from './placed'
import { PARTS, partOf, type Hours, type Part } from './sessions'
import {
  FONT, hline, mark, paintCandles, SANS, paintFill, paintFootprint, paintPineDrawings, paintPlot,
  paintPrims, paintProfile, paintShapes, paintTable, seg, setLine, text, tipAt,
  type FootprintBar, type Frame, type Look, type Tip,
} from './paint'
import { indicatorDef, indicatorTitle, makeRunner, type IndicatorDef } from './registry'
import { fmtClock, fmtDate, fmtDateTime, localDate, monthName } from './time'
import { barIndex, heikinAshi, lowerBound, renko, volumeProfile } from './transforms'
import type {
  Bar, ChartType, Drawing, DrawingStyle, IndicatorConf, MarketInfo, Point, ScaleConf,
} from './types'
import { alpha, clamp, decimalsFor, fmtDec, fmtShort } from './util'

/** One chart: its canvas, scales, panes, indicators and everything the
 *  pointer does on it. React gives it data and hears back through `Host`. */

export interface PriceLine {
  id: string
  kind: 'alert' | 'entry' | 'tp' | 'sl' | 'order'
  price: number
  label: string
  color: string
  draggable: boolean
}

export interface CompareSeries {
  id: string
  color: string
  bars: Bar[]
}

export interface EngineData {
  id: string
  info: MarketInfo
  interval: string
  /** what may be shown: under replay, only what had closed by the clock */
  bars: Bar[]
  rev: number
  type: ChartType
  scale: ScaleConf
  indicators: IndicatorConf[]
  compare: CompareSeries[]
  drawings: Drawing[]
  selected: string | null
  tool: string | null
  toolStyle: DrawingStyle | null
  magnet: 0 | 1 | 2
  lockDrawings: boolean
  hideDrawings: boolean
  lines: PriceLine[]
  tz: string
  look: Look
  renkoBox: number
  grid: boolean
  highLow: boolean
  countdown: boolean
  /** which of the market's trading hours the bars cover */
  hours: Hours
  /** a US stock's candles with those outside the regular hours, tinted */
  parts: boolean
  /** its newest price outside them, when the candles do not show it */
  ext: { price: number; part: Part } | null
  live: boolean
  /** clicking picks the bar replay starts from */
  picking: boolean
  /** backtest range */
  from?: number
  to?: number
  /** marks of the replay's paper fills */
  fills: { t: number; price: number; side: 1 | -1; text: string }[]
  focus: { t: number } | null
}

export interface MenuAt {
  x: number
  y: number
  price: number
  t: number
  drawing: Drawing | null
  line: PriceLine | null
  area: 'chart' | 'price'
}

export interface Host {
  needMore: () => void
  activate: () => void
  drawn: (d: Drawing) => void
  changed: (d: Drawing) => void
  select: (id: string | null) => void
  edit: (id: string) => void
  menu: (at: MenuAt) => void
  cross: (t: number | null, price: number | null) => void
  range: (from: number, to: number) => void
  maximize: () => void
  addAlert: (price: number) => void
  lineMoved: (line: PriceLine, price: number) => void
  picked: (t: number) => void
  paneHeights: (h: Record<string, number>) => void
  cancelTool: () => void
  security: (need: SecurityNeed) => Bar[] | null
  footprint: (bars: number) => { tick: number; bars: FootprintBar[]; partial: boolean } | null
  openInterest: () => [number, number][] | null
  /** what is being recorded of the market; null in a replay, which it would
   *  show the present in */
  live: () => { rec: Recorder; pair: Recorder | null; map: (window: string) => LiqMap | null } | null
  /** indicators were worked out anew */
  worked: () => void
  /** the legend and the readouts have something new to show */
  painted: () => void
}

export interface Computed {
  conf: IndicatorConf
  def: IndicatorDef | null
  runner: Runner | null
  res: RunResult | null
  error: string | null
  /** what the legend adds */
  note?: string
  bubbles?: Bubble[]
}

interface Pane {
  uid: string
  top: number
  h: number
  auto: boolean
  lo: number
  hi: number
  log: boolean
}

const AXIS_H = 24
const MIN_BAR = 0.4
const MAX_BAR = 180
const DEFAULT_BAR = 8
/** bars left free right of the newest, at the usual zoom */
const GAP = 8
const COMPARE_COLORS = ['#fab219', '#e040fb', '#00bcd4', '#ff7043', '#66bb6a', '#7e57c2']
export const compareColor = (i: number) => COMPARE_COLORS[i % COMPARE_COLORS.length]

type Drag =
  | { k: 'pan'; x: number; y: number; right: number; pane: Pane; lo: number; hi: number; moved: boolean }
  | { k: 'price'; y: number; pane: Pane; lo: number; hi: number }
  | { k: 'time'; x: number; barW: number }
  | { k: 'split'; y: number; i: number; a: number; b: number }
  | { k: 'handle'; h: Handle; d: Drawing; pane: Pane }
  | { k: 'move'; d: Drawing; pane: Pane; x: number; y: number; moved: boolean }
  | { k: 'line'; line: PriceLine; moved: boolean }
  | { k: 'measure' }
  | { k: 'brush' }

export class ChartEngine {
  readonly canvas: HTMLCanvasElement
  private over: HTMLCanvasElement
  private c: CanvasRenderingContext2D
  private o: CanvasRenderingContext2D
  private host: Host
  private d!: EngineData
  private w = 0
  private h = 0
  private axisW = 64
  private barW = DEFAULT_BAR
  /** bar index at the plot's right edge */
  private right = 0
  /** the bars drawn: Heikin Ashi and Renko are not the market's own */
  bars: Bar[] = []
  private panes: Pane[] = []
  computed: Computed[] = []
  private barColors: Color[] | undefined
  private frame = 0
  private stale = { data: true, paint: true }
  private drag: Drag | null = null
  private touches = new Map<number, { x: number; y: number }>()
  private pinch: { dist: number; barW: number } | null = null
  /** a drawing being placed, or as it is while dragged */
  private draft: Drawing | null = null
  private placed = 0
  private downAt: { x: number; y: number } | null = null
  private override: Drawing | null = null
  private measure: { a: Point; b: Point; done: boolean } | null = null
  /** pointer, in canvas px */
  mouse: { x: number; y: number } | null = null
  private ghost: { t: number; price: number | null } | null = null
  private timer: ReturnType<typeof setInterval>
  private observer: ResizeObserver
  private quiet = false
  private ctrl = false
  private lastMoreAsk = 0
  renkoSize = 0
  private heat = new BookHeat()
  /** marks that say what they are when pointed at */
  private tips: Tip[] = []

  constructor(box: HTMLElement, host: Host) {
    this.host = host
    const mk = () => {
      const el = document.createElement('canvas')
      el.style.cssText = 'position:absolute;inset:0;width:100%;height:100%'
      box.appendChild(el)
      return el
    }
    this.canvas = mk()
    this.over = mk()
    this.over.style.touchAction = 'none'
    this.c = this.canvas.getContext('2d') as CanvasRenderingContext2D
    this.o = this.over.getContext('2d') as CanvasRenderingContext2D
    const el = this.over
    el.addEventListener('pointerdown', this.onDown)
    el.addEventListener('pointermove', this.onMove)
    el.addEventListener('pointerup', this.onUp)
    el.addEventListener('pointercancel', this.onUp)
    el.addEventListener('pointerleave', this.onLeave)
    el.addEventListener('wheel', this.onWheel, { passive: false })
    el.addEventListener('dblclick', this.onDouble)
    el.addEventListener('contextmenu', this.onMenu)
    this.observer = new ResizeObserver(() => this.resize(box))
    this.observer.observe(box)
    this.timer = setInterval(() => {
      if (this.d?.countdown && this.d.live) this.invalidate()
    }, 1000)
    this.resize(box)
  }

  destroy() {
    cancelAnimationFrame(this.frame)
    clearInterval(this.timer)
    this.observer.disconnect()
    this.canvas.remove()
    this.over.remove()
  }

  private resize(box: HTMLElement) {
    const w = box.clientWidth
    const h = box.clientHeight
    const dpr = window.devicePixelRatio || 1
    for (const el of [this.canvas, this.over]) {
      el.width = Math.round(w * dpr)
      el.height = Math.round(h * dpr)
      el.getContext('2d')?.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    this.w = w
    this.h = h
    this.invalidate()
    // at once: a resized canvas is blank until it is painted
    if (this.d && w > 0 && h > 0) this.paint()
  }

  // -------------------------------------------------------------- data in

  set(next: EngineData) {
    const old = this.d
    this.d = next
    const other = !old || old.id !== next.id || old.interval !== next.interval || old.hours !== next.hours
    if (
      other || old.bars !== next.bars || old.rev !== next.rev || old.type !== next.type ||
      old.indicators !== next.indicators || old.renkoBox !== next.renkoBox ||
      old.info !== next.info || old.from !== next.from || old.to !== next.to || old.look !== next.look
    ) this.stale.data = true
    if (other) {
      this.bars = []
      this.draft = null
      this.measure = null
      this.override = null
      for (const p of this.panes) p.auto = true
    }
    if (old && old.tool !== next.tool) {
      this.draft = null
      this.placed = 0
    }
    if (next.focus && next.focus !== old?.focus) this.centerOn(next.focus.t)
    this.over.style.cursor = next.tool || next.picking ? 'crosshair' : ''
    this.invalidate()
  }

  /** Data from outside the bars (security series, footprints) has come. */
  refresh() {
    this.stale.data = true
    this.invalidate()
  }

  invalidate() {
    this.stale.paint = true
    if (!this.frame) {
      this.frame = requestAnimationFrame(() => {
        this.frame = 0
        if (this.d && this.w > 0 && this.h > 0) this.paint()
      })
    }
  }

  private compute() {
    const d = this.d
    const before = this.bars
    const oldLen = before.length
    if (d.type === 'heikin') this.bars = heikinAshi(d.bars)
    else if (d.type === 'renko') {
      const r = renko(d.bars, d.renkoBox)
      this.bars = r.bars
      this.renkoSize = r.size
    } else this.bars = d.bars
    const n = this.bars.length

    if (oldLen === 0 && n > 0) {
      this.right = n - 1 + this.gap
    } else if (n > 0 && this.firstT !== this.bars[0].t) {
      // a page came in on the left (or old bars went): what is in sight stays
      if (this.bars[0].t < this.firstT) this.right += lowerBound(this.bars, this.firstT)
      else this.right -= lowerBound(before, this.bars[0].t)
      if (this.right < 1) this.right = n - 1 + this.gap
    } else if (n > this.lastN && this.right >= this.lastN - 1) {
      this.right += n - this.lastN
    } else if (n < this.lastN && this.right > n + GAP * 4) {
      this.right = n - 1 + this.gap // replay cut it short
    }
    this.firstT = n ? this.bars[0].t : 0
    this.lastN = n

    // indicators keep their runner, and with it their state, between ticks
    const old = new Map(this.computed.map((x) => [x.conf.uid, x]))
    this.barColors = undefined
    this.computed = d.indicators.map((conf) => {
      const def = indicatorDef(conf.kind)
      const prev = old.get(conf.uid)
      const x: Computed = { conf, def, runner: null, res: null, error: null }
      if (!def) {
        x.error = 'This indicator no longer exists'
        return x
      }
      if (def.errors) {
        x.error = def.errors.map((e) => (e.line ? `line ${e.line}: ${e.message}` : e.message)).join('\n')
        return x
      }
      x.runner = prev && prev.def === def ? prev.runner : makeRunner(def)
      const strategy = def.script?.kind === 'strategy'
      if (!x.runner || n === 0 || (this.isHidden(conf) && !strategy)) return x
      try {
        x.res = x.runner.update(this.bars, this.envFor(conf.inputs))
        if (def.special) this.special(x)
        if (x.res.error) x.error = `line ${x.res.error.line}: ${x.res.error.message}`
      } catch (e) {
        x.error = e instanceof Error ? e.message : String(e)
      }
      if (x.res?.barcolor && !this.isHidden(conf)) this.barColors = x.res.barcolor
      return x
    })
    this.layoutPanes()
    this.host.worked()
  }

  /** Works out what came while nothing is painted: a page in the background
   *  gets no frames, and its scripts' alerts are still wanted. */
  work() {
    if (!this.d || !this.stale.data) return
    this.stale.data = false
    this.compute()
  }
  private firstT = 0
  private lastN = 0

  isHidden = (conf: IndicatorConf) => !!conf.hidden || !!conf.hideOn?.includes(this.d.interval)

  private envFor(inputs: Record<string, InputValue>): RunEnv {
    const { info, interval, look } = this.d
    return {
      inputs, symbol: info.id, interval, mintick: info.tick, timezone: info.timezone,
      type: info.type || 'crypto', currency: info.currency, description: info.name,
      lastClosed: !this.d.live, bg: look.bg, fg: look.text, up: look.up, down: look.down, security: this.host.security,
      from: this.d.from, to: this.d.to,
    }
  }

  /** Indicators fed by more than the bars. */
  private special(x: Computed) {
    if (!x.res || !x.def) return
    const n = this.bars.length
    const blank = () => new Array<number>(n).fill(NaN)
    const bars = Number(x.conf.inputs.bars ?? x.def.script?.inputs.find((i) => i.id === 'bars')?.def ?? 30)
    if (x.def.special === 'oi') {
      const pts = this.host.openInterest()
      const v = blank()
      if (pts) {
        let k = 0
        for (let i = 0; i < n; i++) {
          const end = i + 1 < n ? this.bars[i + 1].t : Infinity
          while (k < pts.length && pts[k][0] < end) {
            if (pts[k][0] >= this.bars[i].t) v[i] = pts[k][1]
            k++
          }
        }
      }
      x.res.plots = [{ values: v }]
    } else if (x.def.special === 'delta' || x.def.special === 'cvd') {
      const fp = this.host.footprint(bars)
      const v = blank()
      const colors = new Array<Color>(n).fill(null)
      if (fp) {
        const by = new Map(fp.bars.map((b) => [b.t, b]))
        let sum = 0
        for (let i = Math.max(0, n - bars - 5); i < n; i++) {
          const b = by.get(this.bars[i].t)
          if (!b) continue
          sum += b.delta
          v[i] = x.def.special === 'cvd' ? sum : b.delta
          colors[i] = b.delta >= 0 ? this.d.look.up : this.d.look.down
        }
      }
      x.res.plots = [x.def.special === 'cvd' ? { values: v } : { values: v, colors }]
    } else this.recorded(x)
  }

  /** Indicators of the order flow recorded while they are on a chart. */
  private recorded(x: Computed) {
    const kind = x.def?.special
    if (!x.res || !kind || (!LIVE[kind] && kind !== 'liqmap')) return
    const { info, look } = this.d
    const inp = (id: string) => x.conf.inputs[id] ?? x.def?.script?.inputs.find((i) => i.id === id)?.def
    const perpOnly = kind === 'liq' || kind === 'liqmap'
    if (perpOnly ? !info.perp : !info.depth) {
      x.note = perpOnly ? 'perpetuals only: open the market’s .P' : 'crypto markets only'
      return
    }
    const live = this.host.live()
    if (!live) {
      x.note = 'not in a replay: only the present is recorded'
      return
    }
    const { rec, pair } = live
    const step = this.stepMs()
    if (kind === 'liqmap') {
      const m = live.map(String(inp('window')))
      const side = (name: string, b: LiqMap['above']) => (b ? ` · ${name} ${fmtShort(b.notional)} ≈ ${fmtDec(b.price, info.decimals)}` : '')
      x.note = m ? `estimate${side('shorts above', m.above)}${side('longs below', m.below)}` : 'estimate, on its way…'
      return
    }
    const ch = LIVE[kind]?.own[0] ?? 'trades'
    const trouble = rec.trouble(ch)
    const since = rec.since[ch]
    if (trouble || since === undefined) {
      x.note = trouble ?? 'waiting for the first data…'
      return
    }
    x.note = `since ${fmtClock(since, this.d.tz)}`
    if (kind === 'obi') x.res.plots = obiPlot(rec, this.bars, step, look.up, look.down)
    else if (kind === 'liq') {
      x.res.plots = liqPlots(rec, this.bars, step)
      const floor = Number(inp('bubble'))
      if (floor > 0) x.bubbles = bigLiqs(rec, this.bars, step, floor)
    } else if (kind === 'bigtrades') x.bubbles = bigTrades(rec, this.bars, step, Number(inp('ratio')))
    else if (kind === 'micro') x.note += ` · ${rec.events.length} found`
    else if (kind === 'spcvd' && pair) {
      const [spot, perp] = info.id.endsWith('.P') ? [pair, rec] : [rec, pair]
      const none = pair.trouble('trades')
      if (none) x.note = `${pair.id}: ${none}`
      else {
        x.res.plots = spotPerpPlots(spot, perp, this.bars, step)
        x.note += ` · ${spotPerpText(spot, perp)}`
      }
    }
  }

  // -------------------------------------------------------------- layout

  private layoutPanes() {
    const own = this.computed.filter((x) => x.def?.script && !x.def.script.overlay && !this.isHidden(x.conf))
    const plotH = this.h - AXIS_H
    const share = own.map((x) => clamp(x.conf.height ?? 0.18, 0.05, 0.7))
    const total = share.reduce((s, v) => s + v, 0)
    const k = total > 0.75 ? 0.75 / total : 1
    const old = new Map(this.panes.map((p) => [p.uid, p]))
    const make = (uid: string, top: number, h: number): Pane => {
      const o = old.get(uid)
      return { uid, top, h, auto: o?.auto ?? true, lo: o?.lo ?? 0, hi: o?.hi ?? 1, log: uid === 'main' && this.d.scale.log }
    }
    const mainH = Math.max(40, plotH * (1 - total * k))
    this.panes = [make('main', 0, mainH)]
    let top = mainH
    own.forEach((x, i) => {
      const h = plotH * share[i] * k
      this.panes.push(make(x.conf.uid, top, h))
      top += h
    })
  }

  get plotW() {
    return this.w - this.axisW
  }

  paneRects() {
    return this.panes.map((p) => ({ uid: p.uid, top: p.top, h: p.h }))
  }

  private get gap() {
    return Math.min(GAP, Math.max(1.5, (this.plotW * 0.12) / this.barW))
  }

  private get left() {
    return this.right - this.plotW / this.barW
  }

  private xOf = (i: number) => (i - this.left) * this.barW
  private idxAtX = (x: number) => this.left + x / this.barW

  private visible(): [number, number] {
    const n = this.bars.length
    return [clamp(Math.floor(this.left), 0, n), clamp(Math.ceil(this.right) + 1, 0, n)]
  }

  /** Bar index of a time: between bars, before the first and past the last. */
  private idxOfT = (t: number): number => barIndex(this.bars, t, this.stepMs())

  private tOfIdx = (i: number): number => {
    const b = this.bars
    const n = b.length
    if (n === 0) return 0
    const step = this.stepMs()
    if (i <= 0) return b[0].t + i * step
    if (i >= n - 1) return b[n - 1].t + (i - n + 1) * step
    const k = Math.floor(i)
    return b[k].t + (i - k) * (b[k + 1].t - b[k].t)
  }

  /** Time a bar takes, for places beyond the data. */
  private stepMs() {
    const b = this.bars
    if (this.d.type === 'renko' && b.length > 1) {
      return Math.max(60_000, (b[b.length - 1].t - b[0].t) / (b.length - 1))
    }
    return intervalMs(this.d.interval)
  }

  // --------------------------------------------------------------- scales

  private f = (p: Pane, v: number) => (p.log ? Math.log(Math.max(v, 1e-12)) : v)

  private yOf(p: Pane, v: number): number {
    const lo = this.f(p, p.lo)
    const hi = this.f(p, p.hi)
    const r = (this.f(p, v) - lo) / (hi - lo || 1)
    const share = p.uid === 'main' && this.d.scale.invert ? r : 1 - r
    return p.top + share * p.h
  }

  private vAt(p: Pane, y: number): number {
    const lo = this.f(p, p.lo)
    const hi = this.f(p, p.hi)
    let r = (y - p.top) / (p.h || 1)
    if (!(p.uid === 'main' && this.d.scale.invert)) r = 1 - r
    const v = lo + r * (hi - lo)
    return p.log ? Math.exp(v) : v
  }

  /** The first bar in sight's close: what percentages are of. */
  private base(): number {
    const [from] = this.visible()
    return this.bars[from]?.c || 1
  }

  get percentMode() {
    return this.d.scale.percent || this.d.compare.length > 0
  }

  /** A compared market's closes in this chart's prices: both start at the
   *  same height at the first bar in sight. */
  private compareAt(s: CompareSeries): (i: number) => number {
    const [from] = this.visible()
    const at = (i: number): number => {
      const t = this.bars[i]?.t
      if (t === undefined || s.bars.length === 0) return NaN
      const k = lowerBound(s.bars, t + 1) - 1
      return k < 0 ? NaN : s.bars[k].c
    }
    const first = at(from)
    const base = this.base()
    return (i) => (base * at(i)) / first
  }

  private autoscale(p: Pane) {
    const [from, to] = this.visible()
    if (to <= from) return
    let lo = Infinity
    let hi = -Infinity
    const see = (v: number) => {
      if (Number.isFinite(v)) {
        if (v < lo) lo = v
        if (v > hi) hi = v
      }
    }
    if (p.uid === 'main') {
      const closes = ['line', 'area', 'baseline'].includes(this.d.type)
      for (let i = from; i < to; i++) {
        see(closes ? this.bars[i].c : this.bars[i].l)
        see(closes ? this.bars[i].c : this.bars[i].h)
      }
      for (const s of this.d.compare) {
        const at = this.compareAt(s)
        for (let i = from; i < to; i++) see(at(i))
      }
    }
    // an overlay may widen the candles' range, but not flatten them
    const core = hi - lo
    const [cLo, cHi] = [lo, hi]
    for (const x of this.computed) {
      if (!x.res || !x.def?.script || this.isHidden(x.conf)) continue
      if (p.uid === 'main' ? x.conf.noScale : x.conf.uid !== p.uid) continue
      const at = placed(x.def.script, x.res, p.uid === 'main')
      if (!at) continue
      for (const { def, s } of at.plots) {
        if (!def.visible || x.conf.off?.includes(def.id)) continue
        const a = Math.max(0, from - def.offset)
        const b = Math.min(s.values.length, to - def.offset)
        for (let i = a; i < b; i++) see(s.values[i])
        if (def.style === 'columns' || def.style === 'histogram') see(def.histbase)
      }
      for (const c of at.candles) for (let i = from; i < to; i++) { see(c.l[i]); see(c.h[i]) }
      if (p.uid !== 'main') {
        for (const h of at.hlines) see(h.price)
        const dr = at.drawings
        for (const b of dr.boxes) if (b.right >= from && b.left <= to) { see(b.top); see(b.bottom) }
        for (const l of dr.labels) if (l.yloc === 'price' && l.x >= from && l.x <= to) see(l.y)
      }
    }
    if (p.uid === 'main' && core > 0) {
      lo = Math.max(lo, cLo - core)
      hi = Math.min(hi, cHi + core)
    }
    if (!(hi >= lo)) return
    if (hi === lo) {
      const d = Math.abs(hi) * 0.01 || 1
      lo -= d
      hi += d
    }
    const pad = p.uid === 'main' ? 0.08 : 0.1
    if (p.log && lo > 0) {
      const k = (hi / lo) ** pad
      p.lo = lo / k
      p.hi = hi * k
    } else {
      const zeroed = p.uid !== 'main' && lo === 0
      p.lo = lo - (zeroed ? 0 : (hi - lo) * pad)
      p.hi = hi + (hi - lo) * pad
    }
  }

  // -------------------------------------------------------------- numbers

  decimalsOf(uid: string): number {
    if (uid === 'main') return this.d.info.decimals
    const x = this.computed.find((c) => c.conf.uid === uid)
    if (x?.def?.script?.precision != null) return x.def.script.precision
    const p = this.panes.find((q) => q.uid === uid)
    return p ? Math.min(8, decimalsFor(p.hi - p.lo)) : 2
  }

  fmtValue(uid: string, v: number): string {
    if (!Number.isFinite(v)) return '—'
    const x = this.computed.find((c) => c.conf.uid === uid)
    const fmt = x?.def?.script?.format
    if (uid !== 'main' && (fmt === 'volume' || Math.abs(v) >= 1e6)) return fmtShort(v)
    if (fmt === 'percent') return `${v.toFixed(2)}%`
    return fmtDec(v, this.decimalsOf(uid))
  }

  private axisText(p: Pane, v: number): string {
    if (p.uid === 'main' && this.percentMode) {
      const pct = (v / this.base() - 1) * 100
      return `${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%`
    }
    return this.fmtValue(p.uid, v)
  }

  private ticks(p: Pane): number[] {
    const want = Math.max(2, Math.floor(p.h / 46))
    const out: number[] = []
    if (p.uid === 'main' && this.percentMode) {
      const b = this.base()
      for (const v of niceTicks((p.lo / b - 1) * 100, (p.hi / b - 1) * 100, want)) out.push(b * (1 + v / 100))
      return out
    }
    if (p.log && p.hi / p.lo > 1.6) {
      // even steps on screen, rounded to what reads well
      for (let k = 0; k <= want; k++) {
        const v = this.vAt(p, p.top + (p.h * k) / want)
        const mag = 10 ** Math.floor(Math.log10(v) - 1)
        out.push(Math.round(v / mag) * mag)
      }
      return out
    }
    return niceTicks(p.lo, p.hi, want)
  }

  // ---------------------------------------------------------------- paint

  private frameOf(p: Pane): Frame {
    const [from, to] = this.visible()
    return {
      bars: this.bars, from, to, barW: this.barW, w: this.plotW, top: p.top, h: p.h,
      x: this.xOf, y: (v) => this.yOf(p, v),
    }
  }

  mapper(p: Pane = this.panes[0]): Mapper {
    return {
      bars: this.bars, w: this.plotW, top: p.top, h: p.h, tz: this.d.tz,
      decimals: this.decimalsOf(p.uid),
      x: (t) => this.xOf(this.idxOfT(t)), y: (v) => this.yOf(p, v),
      tAt: (x) => this.tOfIdx(this.idxAtX(x)), pAt: (y) => this.vAt(p, y),
      idx: this.idxOfT, tOfIdx: this.tOfIdx,
    }
  }

  private paint() {
    if (this.stale.data) {
      this.stale.data = false
      this.compute()
    }
    this.stale.paint = false
    this.tips = []
    this.layoutPanes()
    for (const p of this.panes) if (p.auto) this.autoscale(p)
    this.measureAxis()

    const { c, d } = this
    const { look } = d
    c.fillStyle = look.bg
    c.fillRect(0, 0, this.w, this.h)
    const times = this.timeTicks()
    for (const p of this.panes) this.paintPane(p, times)
    this.paintAxes(times)
    this.paintOver()
    this.host.painted()

    // ask for the page before when the left edge comes near
    const now = Date.now()
    if (this.bars.length > 0 && this.left < 40 && now - this.lastMoreAsk > 300) {
      this.lastMoreAsk = now
      this.host.needMore()
    }
  }

  private measureAxis() {
    const { c } = this
    c.font = `11px ${FONT}`
    let w = 48
    for (const p of this.panes) {
      for (const v of [p.lo, p.hi]) w = Math.max(w, c.measureText(this.axisText(p, v)).width + 18)
    }
    // only grows by steps, or the chart shivers as the digits change
    this.axisW = Math.min(130, Math.ceil(w / 8) * 8)
  }

  private paintPane(p: Pane, times: { i: number; text: string }[]) {
    const { c, d } = this
    const { look } = d
    const fr = this.frameOf(p)
    c.save()
    c.beginPath()
    c.rect(0, p.top, this.plotW, p.h)
    c.clip()

    if (d.grid) {
      setLine(c, look.grid, 1)
      for (const v of this.ticks(p)) {
        const y = Math.round(this.yOf(p, v)) + 0.5
        seg(c, 0, y, this.plotW, y)
      }
      for (const t of times) {
        const x = Math.round(this.xOf(t.i)) + 0.5
        seg(c, x, p.top, x, p.top + p.h)
      }
    }
    if (d.parts) this.paintParts(fr)
    if (p.uid === 'main') {
      text(c, `${d.info.code} · ${d.interval}`, this.plotW / 2, p.top + p.h / 2, alpha(look.text, 0.045), Math.min(64, this.plotW / 10), 'center')
    }

    const mine = this.computed.flatMap((x) => {
      if (!x.res || !x.def?.script || this.isHidden(x.conf) || (p.uid !== 'main' && x.conf.uid !== p.uid)) return []
      const at = placed(x.def.script, x.res, p.uid === 'main')
      return at ? [{ x, at }] : []
    })
    const under = ({ x }: { x: Computed }) => p.uid === 'main' && (x.conf.behind || UNDER.has(x.def?.special))
    for (const { x, at } of mine) if (!x.conf.off?.includes('bgcolor')) for (const bg of at.bg) this.paintBg(fr, bg)
    if (p.uid === 'main') {
      for (const m of mine) if (under(m)) this.paintIndicator(p, fr, m.x, m.at)
      const footprint = mine.some(({ x }) => x.def?.special === 'footprint') && this.barW > 34
      c.globalAlpha = footprint ? 0.35 : 1
      paintCandles(c, fr, d.type, look, this.barColors, (p.lo + p.hi) / 2)
      c.globalAlpha = 1
      this.paintCompare(fr)
    }
    for (const m of mine) if (!under(m)) this.paintIndicator(p, fr, m.x, m.at)
    if (p.uid === 'main') {
      for (const x of this.computed) if (x.bubbles && !this.isHidden(x.conf)) this.paintBubbles(fr, x.bubbles)
      this.paintStrategies(fr)
      this.paintFills(fr)
      if (d.highLow) this.paintHighLow(p, fr)
      if (d.ext) {
        const { name, color } = PARTS[d.ext.part]
        const y = this.yOf(p, d.ext.price)
        hline(c, y, 0, this.plotW, color, 1, 'dashed')
        text(c, name, this.plotW - 10, y - 9, color, 10.5, 'right')
      }
      this.paintLines(p)
    }
    if (!d.hideDrawings) {
      const m = this.mapper(p)
      for (const dr of d.drawings) {
        if (dr.hidden || (dr.pane ?? 'main') !== p.uid) continue
        const live = this.override?.id === dr.id ? this.override : dr
        paintPrims(c, primsOf(live, m), dr.id === d.selected)
      }
    }
    c.restore()
  }

  /** The pre-market and the after-hours, a run of candles at a time. */
  private paintParts(f: Frame) {
    for (let i = f.from; i < f.to; ) {
      const part = partOf(this.bars[i].t)
      let j = i + 1
      while (j < f.to && partOf(this.bars[j].t) === part) j++
      if (part) {
        // the space from one candle to the next, not only its body
        const half = (f.x(i + 1) - f.x(i)) / 2
        this.c.fillStyle = alpha(PARTS[part].color, 0.07)
        this.c.fillRect(f.x(i) - half, f.top, f.x(j - 1) - f.x(i) + 2 * half, f.h)
      }
      i = j
    }
  }

  private paintBg(f: Frame, bg: Color[]) {
    for (let i = f.from; i < f.to; i++) {
      const col = bg[i]
      if (!col) continue
      this.c.fillStyle = col
      this.c.fillRect(f.x(i) - f.barW / 2, f.top, f.barW + 0.5, f.h)
    }
  }

  private paintIndicator(p: Pane, f: Frame, x: Computed, at: Placed) {
    const { c, d } = this
    const res = x.res as RunResult
    const script = x.def?.script
    if (!script) return
    const off = new Set(x.conf.off ?? [])
    if (x.def?.special === 'vpvr') {
      const inp = (id: string) => x.conf.inputs[id] ?? script.inputs.find((i) => i.id === id)?.def
      const vp = volumeProfile(this.bars, f.from, f.to, Number(inp('rows')), Number(inp('va')))
      const col = (id: string) => x.conf.colors?.[id] ?? script.plots.find((q) => q.id === id)?.color ?? d.look.accent
      if (vp) paintProfile(c, f, vp, Number(inp('width')), inp('showVa') !== false, { up: col('up'), down: col('down'), poc: col('poc'), va: col('va') })
      return
    }
    if (x.def?.special === 'footprint') {
      const n = Number(x.conf.inputs.bars ?? 30)
      const fp = this.host.footprint(n)
      if (fp) paintFootprint(c, f, new Map(fp.bars.map((b) => [b.t, b])), fp.tick, Number(x.conf.inputs.ratio ?? 3), d.look)
      return
    }
    if (x.def?.special === 'heatmap' || x.def?.special === 'liqmap') {
      const live = this.host.live()
      if (!live) return
      const at: Place = { x: this.xOfT, y: f.y, w: this.plotW, top: p.top, h: p.h, log: p.log }
      if (x.def.special === 'heatmap') this.heat.paint(c, live.rec.id, live.rec.cols, live.rec.step, at, contrast(d.look.bg) === '#ffffff')
      else {
        const m = d.info.perp ? live.map(String(x.conf.inputs.window ?? '24h')) : null
        if (m) paintLiqMap(c, m, at)
      }
      return
    }
    if (x.def?.special === 'micro') {
      this.paintMicro(f)
      return
    }
    // fills first, so that the lines lie on them
    const valueOf = (id: string): ((i: number) => number) | null => {
      const k = at.defs.findIndex((q) => q.id === id)
      if (k >= 0) {
        const v = res.plots[k]?.values ?? []
        const o = at.defs[k].offset
        return (i) => v[i - o] ?? NaN
      }
      const h = res.hlines.find((q) => q.id === id)
      return h ? () => h.price : null
    }
    // a fill between shifted plots reaches as far as they do
    const shift = Math.max(0, ...at.defs.map((q) => q.offset))
    const wide = { ...f, from: Math.max(0, f.from - 1), to: Math.min(this.bars.length + shift, Math.ceil(this.right) + 1) }
    // and one between levels across the whole pane, as they do
    const across = { ...f, from: Math.floor(this.left) - 1, to: Math.ceil(this.right) + 1 }
    for (const fl of at.fills) {
      if (off.has(fl.id)) continue
      const a = valueOf(fl.a)
      const b = valueOf(fl.b)
      const from = at.defs.find((q) => q.id === fl.a)
      if (a && b) paintFill(c, from ? wide : across, fl, a, b, from ? from.offset : null, x.conf.colors?.[fl.id])
    }
    for (const h of at.hlines) {
      const col = h.color && (x.conf.colors?.[h.id] ?? h.color)
      if (!off.has(h.id) && col) hline(c, f.y(h.price), 0, f.w, col, h.width, h.style)
    }
    for (const pc of at.candles) {
      if (off.has(pc.id)) continue
      const own = pc.o.map((o, i): Bar => ({ t: 0, o, h: pc.h[i], l: pc.l[i], c: pc.c[i], v: 0 }))
      const from = Math.max(f.from, 0)
      const keep = pc.color.map((col, i): Color => (Number.isNaN(pc.c[i]) ? null : col))
      paintCandles(c, { ...f, bars: own, from, to: Math.min(f.to, own.length) }, pc.kind === 'bar' ? 'bars' : 'candles', d.look, keep)
    }
    for (const { def, s } of at.plots) {
      if (!def.visible || off.has(def.id)) continue
      paintPlot(c, wide, def, s, { color: x.conf.colors?.[def.id], width: x.conf.widths?.[def.id], dash: x.conf.dashes?.[def.id] })
    }
    for (const s of at.shapes) if (!off.has(s.id)) paintShapes(c, f, s, x.conf.colors?.[s.id])
    paintPineDrawings(c, f, at.drawings, off, x.conf.colors ?? {}, this.tips)
    if (!off.has('tables')) for (const t of at.drawings.tables) paintTable(c, t, this.plotW, p.top, p.h, this.tips)
  }

  /** Where time `t` is: in the bar it falls in, as much of its width as of
   *  its time. */
  private xOfT = (t: number) => this.xOf(this.idxOfT(t) - 0.5)

  /** Trades or liquidations at their prices, as large as their worth. */
  private paintBubbles(f: Frame, list: Bubble[]) {
    const { c, d } = this
    const seen = list.filter((b) => b.bar >= f.from && b.bar < f.to)
    const most = seen.reduce((m, b) => Math.max(m, b.worth), 0)
    for (const b of seen) {
      const [x, y, r] = [f.x(b.bar), f.y(b.price), 3 + 11 * Math.sqrt(b.worth / most)]
      const color = b.side > 0 ? d.look.up : d.look.down
      c.beginPath()
      c.arc(x, y, r, 0, 7)
      c.fillStyle = alpha(color, 0.35)
      c.fill()
      setLine(c, color, 1)
      c.stroke()
      this.tips.push(tipAt(x, y, r, b.text))
    }
  }

  /** An absorption is a diamond, an iceberg a square; green where the bid
   *  held, red where the offer did. */
  private paintMicro(f: Frame) {
    const { c, d } = this
    const step = this.stepMs()
    for (const e of this.host.live()?.rec.events ?? []) {
      const t = (e.start + e.end) / 2
      const bar = barAt(this.bars, t, step)
      if (bar < f.from || bar >= f.to) continue
      const [x, y] = [this.xOfT(t), f.y(e.price)]
      const color = e.bid ? d.look.up : d.look.down
      c.fillStyle = color
      setLine(c, color, 1.6)
      if (e.kind === 'iceberg') c.strokeRect(x - 4, y - 4, 8, 8)
      else mark(c, 'diamond', x, y, 5)
      this.tips.push(tipAt(x, y, 6, microText(e)))
    }
  }

  /** Where a strategy's orders filled, on their candles. */
  private paintStrategies(f: Frame) {
    const { c, d } = this
    for (const x of this.computed) {
      const st = x.res?.strategy
      if (!st || this.isHidden(x.conf) || x.conf.off?.includes('trades')) continue
      const stacked = new Map<string, number>()
      for (const fl of st.fills) {
        if (fl.bar < f.from || fl.bar >= f.to) continue
        const b = this.bars[fl.bar]
        const buy = fl.side === 1
        const key = `${fl.bar}${buy}`
        const k = stacked.get(key) ?? 0
        stacked.set(key, k + 1)
        const cx = f.x(fl.bar)
        const col = fl.entry ? (buy ? '#2962ff' : '#e040fb') : '#fab219'
        const y = buy ? f.y(b.l) + 10 + k * 26 : f.y(b.h) - 10 - k * 26
        c.fillStyle = col
        mark(c, buy ? 'arrowup' : 'arrowdown', cx, y, 5)
        if (this.barW > 5) text(c, fl.label, cx, y + (buy ? 14 : -14), col, 10, 'center')
        if (this.barW > 3) {
          // the price itself: entries on the candle's left, exits on its right
          const py = f.y(fl.price)
          setLine(c, col, 2)
          const side = fl.entry ? -1 : 1
          seg(c, cx, py, cx + side * Math.max(4, this.barW * 0.5), py)
        }
      }
      const focus = d.focus
      if (focus) {
        const i = Math.round(this.idxOfT(focus.t))
        const b = this.bars[i]
        if (b) {
          setLine(c, '#fab219', 2)
          c.beginPath()
          c.arc(f.x(i), f.y((b.h + b.l) / 2), Math.max(16, Math.abs(f.y(b.h) - f.y(b.l)) / 2 + 12), 0, 7)
          c.stroke()
        }
      }
    }
  }

  private paintFills(f: Frame) {
    for (const x of this.d.fills) {
      const i = Math.round(this.idxOfT(x.t))
      if (i < f.from || i >= f.to) continue
      const buy = x.side === 1
      const y = f.y(x.price)
      this.c.fillStyle = buy ? this.d.look.up : this.d.look.down
      mark(this.c, buy ? 'triangleup' : 'triangledown', f.x(i), buy ? y + 9 : y - 9, 6)
      text(this.c, x.text, f.x(i), buy ? y + 23 : y - 23, this.d.look.text, 10, 'center')
    }
  }

  private paintCompare(f: Frame) {
    for (const s of this.d.compare) {
      const at = this.compareAt(s)
      setLine(this.c, s.color, 1.8)
      this.c.beginPath()
      let on = false
      for (let i = f.from; i < f.to; i++) {
        const v = at(i)
        if (Number.isNaN(v)) continue
        if (on) this.c.lineTo(f.x(i), f.y(v))
        else this.c.moveTo(f.x(i), f.y(v))
        on = true
      }
      this.c.stroke()
    }
  }

  /** The highest and lowest price in sight, beside their wicks. */
  private paintHighLow(p: Pane, f: Frame) {
    if (f.to - f.from < 5) return
    let hi = f.from
    let lo = f.from
    for (let i = f.from; i < f.to; i++) {
      if (this.bars[i].h > this.bars[hi].h) hi = i
      if (this.bars[i].l < this.bars[lo].l) lo = i
    }
    const put = (i: number, v: number) => {
      const x = f.x(i)
      const right = x < f.w / 2
      const y = this.yOf(p, v)
      setLine(this.c, this.d.look.muted, 1)
      seg(this.c, x, y, x + (right ? 22 : -22), y)
      text(this.c, fmtDec(v, this.d.info.decimals), x + (right ? 26 : -26), y, this.d.look.muted, 10, right ? 'left' : 'right', 'middle', undefined, FONT)
    }
    put(hi, this.bars[hi].h)
    put(lo, this.bars[lo].l)
  }

  private paintLines(p: Pane) {
    for (const l of this.d.lines) {
      const price = this.drag?.k === 'line' && this.drag.line.id === l.id ? this.drag.line.price : l.price
      const y = this.yOf(p, price)
      if (y < p.top - 20 || y > p.top + p.h + 20) continue
      hline(this.c, y, 0, this.plotW, l.color, 1, l.kind === 'entry' ? 'solid' : 'dashed')
      text(this.c, l.label, this.plotW - 10, y - 9, l.color, 10.5, 'right')
    }
  }

  // ----------------------------------------------------------------- axes

  private tag(p: Pane, v: number, bg: string, fg: string, s = this.axisText(p, v), sub = '') {
    const y = this.yOf(p, v)
    if (y < p.top - 2 || y > p.top + p.h + 2) return
    const { c } = this
    const hgt = sub ? 30 : 17
    const top = clamp(y - 8.5, p.top, Math.max(p.top, p.top + p.h - hgt))
    c.fillStyle = bg
    c.fillRect(this.plotW + 1, top, this.axisW - 1, hgt)
    text(c, s, this.plotW + 7, top + 8.5, fg, 11, 'left', 'middle', undefined, FONT)
    if (sub) text(c, sub, this.plotW + 7, top + 22, fg, 10, 'left', 'middle', undefined, FONT)
  }

  private paintAxes(times: { i: number; text: string; strong: boolean }[]) {
    const { c, d } = this
    const { look } = d
    const base = this.h - AXIS_H
    c.fillStyle = look.bg
    c.fillRect(this.plotW, 0, this.axisW, this.h)
    c.fillRect(0, base, this.w, AXIS_H)
    setLine(c, look.border, 1)
    seg(c, this.plotW + 0.5, 0, this.plotW + 0.5, base)
    seg(c, 0, base + 0.5, this.w, base + 0.5)
    for (const p of this.panes) {
      if (p.top > 0) {
        setLine(c, look.border, 1)
        seg(c, 0, Math.round(p.top) + 0.5, this.w, Math.round(p.top) + 0.5)
      }
      for (const v of this.ticks(p)) {
        const y = this.yOf(p, v)
        if (y > p.top + 6 && y < p.top + p.h - 5) {
          text(c, this.axisText(p, v), this.plotW + 7, y, look.muted, 11, 'left', 'middle', undefined, FONT)
        }
      }
    }
    for (const t of times) {
      text(c, t.text, this.xOf(t.i), base + AXIS_H / 2, t.strong ? look.text : look.muted, 11, 'center', 'middle', undefined, FONT)
    }

    // newest values of the indicators
    for (const x of this.computed) {
      if (!x.res || !x.def?.script || this.isHidden(x.conf) || x.conf.off?.includes('tags')) continue
      for (const p of this.panes) {
        if (p.uid !== 'main' && p.uid !== x.conf.uid) continue
        for (const { def, s } of placed(x.def.script, x.res, p.uid === 'main')?.plots ?? []) {
          if (!def.visible || x.conf.off?.includes(def.id)) continue
          const i = s.values.length - 1
          const v = s.values[i]
          const col = x.conf.colors?.[def.id] ?? s.colors?.[i] ?? def.color
          if (v === undefined || Number.isNaN(v) || !col) continue
          this.tag(p, v, col, contrast(col), this.axisText(p, v))
        }
      }
    }
    const main = this.panes[0]
    if (d.ext) this.tag(main, d.ext.price, PARTS[d.ext.part].color, contrast(PARTS[d.ext.part].color))
    for (const s of d.compare) {
      const at = this.compareAt(s)
      const v = at(this.bars.length - 1)
      if (!Number.isNaN(v)) this.tag(main, v, s.color, contrast(s.color))
    }
    for (const l of d.lines) {
      const price = this.drag?.k === 'line' && this.drag.line.id === l.id ? this.drag.line.price : l.price
      this.tag(main, price, l.color, contrast(l.color), (l.kind === 'alert' ? '◷ ' : '') + fmtDec(price, d.info.decimals))
    }
    if (!d.hideDrawings) {
      for (const dr of d.drawings) {
        if (dr.hidden || dr.pane) continue
        for (const v of axisPrices(this.override?.id === dr.id ? this.override : dr)) this.tag(main, v, dr.style.color, contrast(dr.style.color))
      }
    }
    const last = this.bars[this.bars.length - 1]
    if (last) {
      const up = last.c >= last.o
      const col = up ? look.up : look.down
      const y = this.yOf(main, last.c)
      if (y > main.top && y < main.top + main.h) hline(c, y, 0, this.plotW, alpha(col, 0.8), 1, 'dotted')
      this.tag(main, last.c, col, contrast(col), this.axisText(main, last.c), this.countdown(last))
    }
    c.setLineDash([])
  }

  /** Time left of the bar being made. */
  private countdown(last: Bar): string {
    if (!this.d.countdown || !this.d.live || this.d.type === 'renko') return ''
    if (splitInterval(this.d.interval).unit === 'M') return ''
    const left = last.t + intervalMs(this.d.interval) - Date.now()
    if (left <= 0 || left > intervalMs(this.d.interval)) return ''
    const s = Math.floor(left / 1000)
    const h = Math.floor(s / 3600)
    const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0')
    const ss = String(s % 60).padStart(2, '0')
    return h >= 24 ? `${Math.floor(h / 24)}d ${h % 24}h` : h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`
  }

  /** The zone dates are read in: a daily bar's day is its exchange's. */
  get zone() {
    return isIntraday(this.d.interval) ? this.d.tz : this.d.info.timezone
  }

  private timeTicks(): { i: number; text: string; strong: boolean }[] {
    const [from, to] = this.visible()
    if (to - from < 2) return []
    const tz = this.zone
    const intraday = isIntraday(this.d.interval)
    // rank each bar by the largest unit that turns over at it
    const cand: { i: number; rank: number; text: string }[] = []
    let prev = localDate(this.bars[Math.max(0, from - 1)].t, tz)
    for (let i = Math.max(from, 1); i < to; i++) {
      const t = localDate(this.bars[i].t, tz)
      const day = t.getUTCDate()
      const mins = t.getUTCHours() * 60 + t.getUTCMinutes()
      let rank = 0
      let s = ''
      if (t.getUTCFullYear() !== prev.getUTCFullYear()) {
        rank = 9
        s = String(t.getUTCFullYear())
      } else if (t.getUTCMonth() !== prev.getUTCMonth()) {
        rank = 8
        s = monthName(t.getUTCMonth())
      } else if (day !== prev.getUTCDate()) {
        rank = 6
        s = String(day)
      } else if (intraday) {
        s = fmtClock(this.bars[i].t, tz)
        rank = mins % 360 === 0 ? 5 : mins % 180 === 0 ? 4 : mins % 60 === 0 ? 3 : mins % 30 === 0 ? 2 : mins % 15 === 0 ? 1.5 : mins % 5 === 0 ? 1 : 0.5
      }
      prev = t
      if (rank > 0) cand.push({ i, rank, text: s })
    }
    cand.sort((a, b) => b.rank - a.rank || a.i - b.i)
    const gap = 62 / this.barW
    const taken: { i: number; text: string; strong: boolean }[] = []
    for (const x of cand) {
      if (taken.every((t) => Math.abs(t.i - x.i) >= gap)) taken.push({ i: x.i, text: x.text, strong: x.rank >= 8 })
      if (taken.length > this.plotW / 62) break
    }
    return taken
  }

  // -------------------------------------------------------------- overlay

  /** Pointer, handles and what is being placed: cheap to paint alone. */
  private paintOver() {
    const { o, d } = this
    const { look } = d
    o.clearRect(0, 0, this.w, this.h)
    const base = this.h - AXIS_H
    o.save()
    o.beginPath()
    o.rect(0, 0, this.plotW, base)
    o.clip()

    if (d.picking && this.mouse && this.mouse.x < this.plotW) {
      const i = Math.round(this.idxAtX(this.mouse.x))
      const x = this.xOf(i + 0.5)
      o.fillStyle = alpha(look.bg, 0.65)
      o.fillRect(x, 0, this.plotW - x, base)
      setLine(o, look.accent, 2)
      seg(o, x, 0, x, base)
    }
    if (this.draft) {
      const p = this.paneOf(this.draft)
      paintPrims(o, primsOf(this.draft, this.mapper(p)), true)
    }
    if (this.measure) {
      const style: DrawingStyle = { color: look.accent, width: 1, dash: 'solid', fill: '', text: '', fontSize: 11, extendL: false, extendR: false }
      paintPrims(o, primsOf({ id: 'm', kind: 'range', points: [this.measure.a, this.measure.b], style }, this.mapper()))
    }
    const sel = d.drawings.find((x) => x.id === d.selected)
    const shown = this.override ?? sel
    if (shown && !d.hideDrawings && !shown.hidden) {
      for (const h of handlesOf(shown, this.mapper(this.paneOf(shown)))) {
        o.beginPath()
        o.arc(h.x, h.y, 4.5, 0, 7)
        o.fillStyle = look.bg
        o.fill()
        setLine(o, shown.style.color, 1.6)
        o.stroke()
      }
    }

    const m = this.mouse
    const inPlot = m && m.x >= 0 && m.x < this.plotW && m.y >= 0 && m.y < base
    if (inPlot && this.bars.length > 0) {
      const i = this.hoverIdx() as number
      const x = Math.round(this.xOf(i)) + 0.5
      setLine(o, look.muted, 1, 'dashed')
      seg(o, x, 0, x, base)
      seg(o, 0, Math.round(m.y) + 0.5, this.plotW, Math.round(m.y) + 0.5)
      // the last painted lies on top
      const tip = [...this.tips].reverse().find((q) => m.x >= q.x0 && m.x <= q.x1 && m.y >= q.y0 && m.y <= q.y1)
      if (tip) {
        o.font = `11.5px ${SANS}`
        const lines = tip.text.split('\n').slice(0, 20)
        const w = Math.max(...lines.map((s) => o.measureText(s).width))
        const [tx, ty] = [clamp(m.x + 14, 8, Math.max(8, this.plotW - w - 12)), clamp(m.y + 22, 14, Math.max(14, base - 12 - (lines.length - 1) * 16))]
        o.fillStyle = look.tag
        o.fillRect(tx - 5, ty - 10, w + 10, lines.length * 16 + 4)
        lines.forEach((s, k) => text(o, s, tx, ty + k * 16, look.tagText, 11.5, 'left', 'middle'))
      }
    } else if (this.ghost) {
      // the crosshair of another chart of the layout
      const x = Math.round(this.xOf(Math.round(this.idxOfT(this.ghost.t)))) + 0.5
      setLine(o, look.muted, 1, 'dashed')
      seg(o, x, 0, x, base)
      if (this.ghost.price !== null) {
        const y = this.yOf(this.panes[0], this.ghost.price)
        if (y < this.panes[0].h) seg(o, 0, y, this.plotW, y)
      }
    }
    o.restore()

    const label = (i: number) => {
      const t = this.tOfIdx(i)
      const s = isIntraday(d.interval) ? fmtDateTime(t, this.zone) : fmtDate(t, this.zone)
      o.font = `11px ${FONT}`
      const w = o.measureText(s).width + 14
      const x = clamp(this.xOf(i) - w / 2, 0, this.plotW - w)
      o.fillStyle = look.tag
      o.fillRect(x, base + 1, w, 18)
      text(o, s, x + 7, base + 10, look.tagText, 11, 'left', 'middle', undefined, FONT)
    }
    if (inPlot && this.bars.length > 0) {
      label(this.hoverIdx() as number)
      const p = this.paneAt(m.y)
      if (p) {
        o.fillStyle = look.tag
        o.fillRect(this.plotW + 1, m.y - 9, this.axisW - 1, 18)
        text(o, this.axisText(p, this.vAt(p, m.y)), this.plotW + 7, m.y, look.tagText, 11, 'left', 'middle', undefined, FONT)
        if (p.uid === 'main' && !d.tool && !d.picking) {
          // the ⊕ that puts an alert at this price
          o.beginPath()
          o.arc(this.plotW - 11, m.y, 8, 0, 7)
          o.fillStyle = look.tag
          o.fill()
          setLine(o, look.tagText, 1.4)
          seg(o, this.plotW - 15, m.y, this.plotW - 7, m.y)
          seg(o, this.plotW - 11, m.y - 4, this.plotW - 11, m.y + 4)
        }
      }
    } else if (this.ghost) label(Math.round(this.idxOfT(this.ghost.t)))
    o.setLineDash([])
  }

  /** Bar under the pointer (may be past the last one), null when it is away. */
  hoverIdx(): number | null {
    return this.mouse && this.mouse.x < this.plotW ? Math.round(this.idxAtX(this.mouse.x)) : null
  }

  /** The bar the legend reads: under the pointer, else the newest. */
  readIdx(): number {
    const n = this.bars.length
    const i = this.hoverIdx() ?? (this.ghost ? Math.round(this.idxOfT(this.ghost.t)) : null)
    return i === null ? n - 1 : clamp(i, 0, n - 1)
  }

  // ------------------------------------------------------------- pointers

  private paneAt(y: number): Pane | null {
    return this.panes.find((p) => y >= p.top && y < p.top + p.h) ?? null
  }

  private paneOf(d: Drawing): Pane {
    return this.panes.find((p) => p.uid === d.pane) ?? this.panes[0]
  }

  /** The place under the pointer, pulled to the candle's prices by the magnet. */
  private pointAt(x: number, y: number, p: Pane, anchor?: Point): Point {
    const n = this.bars.length
    const i = Math.round(this.idxAtX(x))
    const pt = { t: this.tOfIdx(i), p: this.vAt(p, y) }
    if (this.shift && anchor) {
      // held to 45° steps from the point before
      const ax = this.xOf(this.idxOfT(anchor.t))
      const ay = this.yOf(p, anchor.p)
      const len = Math.hypot(x - ax, y - ay)
      const a = (Math.round(Math.atan2(y - ay, x - ax) / (Math.PI / 4)) * Math.PI) / 4
      return { t: this.tOfIdx(this.idxAtX(ax + len * Math.cos(a))), p: this.vAt(p, ay + len * Math.sin(a)) }
    }
    const mag = this.ctrl ? (this.d.magnet ? 0 : 2) : this.d.magnet
    if (mag && p.uid === 'main' && i >= 0 && i < n) {
      const b = this.bars[i]
      let best = Infinity
      let at = pt.p
      for (const v of [b.o, b.h, b.l, b.c]) {
        const dist = Math.abs(this.yOf(p, v) - y)
        if (dist < best) {
          best = dist
          at = v
        }
      }
      if (mag === 2 || best < 14) pt.p = at
    }
    return pt
  }
  private shift = false

  private hitDrawing(x: number, y: number): { d: Drawing; h: Handle | null } | null {
    const { d } = this
    if (d.hideDrawings) return null
    const sel = d.drawings.find((q) => q.id === d.selected && !q.hidden)
    if (sel && !sel.locked && !d.lockDrawings) {
      const h = handlesOf(sel, this.mapper(this.paneOf(sel))).find((q) => Math.hypot(q.x - x, q.y - y) < 9)
      if (h) return { d: sel, h }
    }
    const p = this.paneAt(y)
    if (!p) return null
    const m = this.mapper(p)
    for (let i = d.drawings.length - 1; i >= 0; i--) {
      const q = d.drawings[i]
      if (q.hidden || (q.pane ?? 'main') !== p.uid) continue
      if (hitsPrims(primsOf(q, m), x, y)) return { d: q, h: null }
    }
    return null
  }

  private hitLine(y: number): PriceLine | null {
    const p = this.panes[0]
    if (!p || y > p.h) return null
    return this.d.lines.find((l) => Math.abs(this.yOf(p, l.price) - y) < 5) ?? null
  }

  private at(e: MouseEvent) {
    const r = this.over.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }

  private onDown = (e: PointerEvent) => {
    if (!this.d || this.bars.length === 0) return
    const { x, y } = this.at(e)
    this.host.activate()
    this.shift = e.shiftKey
    this.ctrl = e.ctrlKey || e.metaKey
    this.mouse = { x, y }
    if (e.pointerType === 'touch') {
      this.touches.set(e.pointerId, { x, y })
      if (this.touches.size === 2) {
        const [a, b] = [...this.touches.values()]
        this.pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y), barW: this.barW }
        this.drag = null
        return
      }
    }
    if (e.button !== 0) return
    this.over.setPointerCapture(e.pointerId)
    this.downAt = { x, y }
    const base = this.h - AXIS_H

    if (y >= base) {
      this.drag = { k: 'time', x, barW: this.barW }
      return
    }
    const split = this.panes.findIndex((p, i) => i > 0 && Math.abs(y - p.top) < 4)
    if (split > 0) {
      this.drag = { k: 'split', y, i: split, a: this.panes[split - 1].h, b: this.panes[split].h }
      return
    }
    const p = this.paneAt(y)
    if (!p) return
    if (x >= this.plotW) {
      this.drag = { k: 'price', y, pane: p, lo: this.f(p, p.lo), hi: this.f(p, p.hi) }
      return
    }
    if (this.d.picking) {
      const i = clamp(Math.round(this.idxAtX(x)), 0, this.bars.length - 1)
      this.host.picked(this.bars[i].t)
      return
    }
    if (this.d.tool) {
      this.placePoint(x, y, p)
      return
    }
    if (this.measure) {
      if (this.measure.done) this.measure = null
      else this.measure.done = true
      this.paintOver()
      return
    }
    if (e.shiftKey && p.uid === 'main') {
      const at = this.pointAt(x, y, p)
      this.measure = { a: at, b: at, done: false }
      this.drag = { k: 'measure' }
      return
    }
    if (p.uid === 'main' && Math.abs(x - (this.plotW - 11)) < 10) {
      this.host.addAlert(this.vAt(p, y))
      return
    }
    const hit = this.hitDrawing(x, y)
    if (hit) {
      if (this.d.selected !== hit.d.id) this.host.select(hit.d.id)
      if (hit.d.locked || this.d.lockDrawings) return
      const pane = this.paneOf(hit.d)
      this.override = hit.d
      this.drag = hit.h ? { k: 'handle', h: hit.h, d: hit.d, pane } : { k: 'move', d: hit.d, pane, x, y, moved: false }
      return
    }
    const ln = p.uid === 'main' ? this.hitLine(y) : null
    if (ln?.draggable) {
      this.drag = { k: 'line', line: { ...ln }, moved: false }
      return
    }
    if (this.d.selected) this.host.select(null)
    this.drag = { k: 'pan', x, y, right: this.right, pane: p, lo: this.f(p, p.lo), hi: this.f(p, p.hi), moved: false }
    this.over.style.cursor = 'grabbing'
  }

  private onMove = (e: PointerEvent) => {
    if (!this.d) return
    const { x, y } = this.at(e)
    this.shift = e.shiftKey
    this.ctrl = e.ctrlKey || e.metaKey
    this.mouse = { x, y }
    if (this.pinch && this.touches.has(e.pointerId)) {
      this.touches.set(e.pointerId, { x, y })
      const [a, b] = [...this.touches.values()]
      const dist = Math.hypot(a.x - b.x, a.y - b.y)
      this.zoomTo(this.pinch.barW * (dist / (this.pinch.dist || 1)), (a.x + b.x) / 2)
      return
    }
    const g = this.drag
    if (!g) {
      if (this.draft && this.placed > 0) this.moveDraft(x, y)
      if (this.measure && !this.measure.done) this.measure.b = this.pointAt(x, y, this.panes[0])
      this.setCursor(x, y)
      this.paintOver()
      this.tellCross()
      this.host.painted()
      return
    }
    switch (g.k) {
      case 'pan': {
        if (!g.moved && Math.hypot(x - g.x, y - g.y) < 3) return
        g.moved = true
        this.right = this.clampRight(g.right - (x - g.x) / this.barW)
        if (!g.pane.auto) {
          const k = ((y - g.y) / g.pane.h) * (g.hi - g.lo) * (g.pane.uid === 'main' && this.d.scale.invert ? -1 : 1)
          this.setRange(g.pane.uid, g.lo + k, g.hi + k)
        }
        this.tellRange()
        break
      }
      case 'price': {
        const k = Math.exp((y - g.y) / 160)
        const mid = (g.lo + g.hi) / 2
        this.setRange(g.pane.uid, mid + (g.lo - mid) * k, mid + (g.hi - mid) * k)
        break
      }
      case 'time':
        this.zoomTo(g.barW * Math.exp((x - g.x) / 200), this.plotW)
        return
      case 'split': {
        const dy = clamp(y - g.y, 30 - g.a, g.b - 30)
        const plotH = this.h - AXIS_H
        const heights: Record<string, number> = {}
        this.panes.forEach((p, i) => {
          const h = i === g.i - 1 ? g.a + dy : i === g.i ? g.b - dy : p.h
          if (p.uid !== 'main') heights[p.uid] = h / plotH
        })
        this.host.paneHeights(heights)
        break
      }
      case 'handle': {
        const at = this.pointAt(x, y, g.pane, g.d.points.length === 2 ? g.d.points[0] : undefined)
        this.override = { ...g.d, points: g.h.move(g.d.points, at) }
        break
      }
      case 'move': {
        if (!g.moved && Math.hypot(x - g.x, y - g.y) < 3) return
        g.moved = true
        const bars = Math.round((x - g.x) / this.barW)
        this.override = { ...g.d, points: moveBy(g.d.points, bars, y - g.y, this.mapper(g.pane)) }
        break
      }
      case 'line':
        g.moved = true
        g.line.price = this.vAt(this.panes[0], y)
        break
      case 'measure':
        if (this.measure) this.measure.b = this.pointAt(x, y, this.panes[0])
        this.paintOver()
        return
      case 'brush':
        if (this.draft) {
          const last = this.draft.points[this.draft.points.length - 1]
          const pane = this.paneOf(this.draft)
          const pt = { t: this.tOfIdx(this.idxAtX(x)), p: this.vAt(pane, y) }
          if (Math.hypot(this.xOf(this.idxOfT(last.t)) - x, this.yOf(pane, last.p) - y) > 3) {
            this.draft = { ...this.draft, points: [...this.draft.points, pt] }
          }
        }
        this.paintOver()
        return
    }
    this.invalidate()
  }

  private onUp = (e: PointerEvent) => {
    this.touches.delete(e.pointerId)
    if (this.touches.size < 2) this.pinch = null
    const g = this.drag
    this.drag = null
    const { x, y } = this.at(e)
    this.over.style.cursor = this.d?.tool || this.d?.picking ? 'crosshair' : ''
    // pressing, dragging and letting go places a tool's points too
    if (this.draft && !g && this.downAt && Math.hypot(x - this.downAt.x, y - this.downAt.y) > 8 && this.placed === 1) {
      const p = this.paneOf(this.draft)
      this.placePoint(x, y, p)
    }
    this.downAt = null
    if (!g) return
    if (g.k === 'brush' && this.draft) {
      if (this.draft.points.length > 2) this.finish(this.draft)
      else this.draft = null
    } else if ((g.k === 'handle' || (g.k === 'move' && g.moved)) && this.override) {
      this.host.changed(this.override)
    } else if (g.k === 'line' && g.moved) {
      this.host.lineMoved(g.line, g.line.price)
    } else if (g.k === 'measure' && this.measure) {
      // a click alone goes on following the pointer until the next one
      this.measure.done = this.measure.a.t !== this.measure.b.t || this.measure.a.p !== this.measure.b.p
    }
    this.override = null
    this.invalidate()
  }

  private onLeave = () => {
    if (this.drag) return
    this.mouse = null
    this.host.cross(null, null)
    if (this.d) this.paintOver()
    this.host.painted()
  }

  private onWheel = (e: WheelEvent) => {
    if (!this.d || this.bars.length === 0) return
    e.preventDefault()
    const { x, y } = this.at(e)
    const unit = e.deltaMode === 1 ? 32 : 1
    if (x >= this.plotW) {
      const p = this.paneAt(y)
      if (!p) return
      const lo = this.f(p, p.lo)
      const hi = this.f(p, p.hi)
      const k = Math.exp((e.deltaY * unit) / 800)
      const mid = (lo + hi) / 2
      this.setRange(p.uid, mid + (lo - mid) * k, mid + (hi - mid) * k)
      this.invalidate()
      return
    }
    if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      this.right = this.clampRight(this.right + ((e.deltaX || e.deltaY) * unit) / this.barW)
      this.tellRange()
      this.invalidate()
      return
    }
    this.zoomTo(this.barW * Math.exp((-e.deltaY * unit) / 500), x)
  }

  private onDouble = (e: MouseEvent) => {
    if (!this.d) return
    const { x, y } = this.at(e)
    if (this.d.tool === 'path' && this.draft) {
      // the second click of the two placed one point too many
      this.finishPath()
      return
    }
    if (x >= this.plotW) {
      const p = this.paneAt(y)
      if (p) p.auto = true
      this.invalidate()
      return
    }
    if (y >= this.h - AXIS_H) {
      this.resetView()
      return
    }
    if (this.d.tool) return
    const hit = this.hitDrawing(x, y)
    if (hit) this.host.edit(hit.d.id)
    else this.host.maximize()
  }

  private onMenu = (e: MouseEvent) => {
    e.preventDefault()
    if (!this.d) return
    if (this.d.tool || this.draft) {
      if (this.d.tool === 'path' && this.draft) this.finishPath()
      this.host.cancelTool()
      return
    }
    if (this.measure) {
      this.measure = null
      this.paintOver()
      return
    }
    const { x, y } = this.at(e)
    const p = this.paneAt(y) ?? this.panes[0]
    const hit = this.hitDrawing(x, y)
    if (hit) this.host.select(hit.d.id)
    this.host.menu({
      x: e.clientX, y: e.clientY, price: this.vAt(this.panes[0], y), t: this.tOfIdx(Math.round(this.idxAtX(x))),
      drawing: hit?.d ?? null, line: p.uid === 'main' ? this.hitLine(y) : null,
      area: x >= this.plotW ? 'price' : 'chart',
    })
  }

  private setCursor(x: number, y: number) {
    let cur = 'crosshair'
    if (y >= this.h - AXIS_H) cur = 'ew-resize'
    else if (this.panes.some((p, i) => i > 0 && Math.abs(y - p.top) < 4)) cur = 'row-resize'
    else if (x >= this.plotW) cur = 'ns-resize'
    else if (!this.d.tool && !this.d.picking) {
      const hit = this.hitDrawing(x, y)
      if (hit) cur = hit.h?.cursor ?? 'pointer'
      else if (y < this.panes[0].h && this.hitLine(y)?.draggable) cur = 'ns-resize'
      else if (y < this.panes[0].h && Math.abs(x - (this.plotW - 11)) < 10) cur = 'pointer'
    }
    this.over.style.cursor = cur
  }

  // -------------------------------------------------------------- placing

  private placePoint(x: number, y: number, p: Pane) {
    const { tool, toolStyle } = this.d
    if (!tool || !toolStyle) return
    const def = toolOf(tool)
    if (!def) return
    if (this.draft) p = this.paneOf(this.draft)
    else if (CANDLES_ONLY.has(tool)) p = this.panes[0]
    const prev = this.draft?.points[this.placed - 1]
    const at = this.pointAt(x, y, p, prev)
    if (!this.draft) {
      const d = startDrawing(tool, at, toolStyle, this.mapper(p))
      if (p.uid !== 'main') d.pane = p.uid
      this.draft = d
      this.placed = 1
      if (def.points === 0) {
        this.drag = { k: 'brush' }
        return
      }
      if (def.points === 1) this.finish(d)
      else if (def.points === -1) this.draft = { ...d, points: [at, at] }
      this.invalidate()
      return
    }
    const pts = this.draft.points.slice()
    if (def.points === -1) {
      pts[pts.length - 1] = at
      this.draft = { ...this.draft, points: [...pts, at] }
      this.placed++
      this.paintOver()
      return
    }
    for (let i = this.placed; i < pts.length; i++) pts[i] = at
    this.draft = { ...this.draft, points: pts }
    this.placed++
    if (this.placed >= def.points) this.finish(this.draft)
    this.invalidate()
  }

  private moveDraft(x: number, y: number) {
    if (!this.draft) return
    const p = this.paneOf(this.draft)
    const at = this.pointAt(x, y, p, this.draft.points[this.placed - 1])
    this.draft = { ...this.draft, points: this.draft.points.map((q, i) => (i >= this.placed ? at : q)) }
  }

  private finishPath() {
    const d = this.draft
    if (!d) return
    const pts = d.points.filter((p, i) => i === 0 || p.t !== d.points[i - 1].t || p.p !== d.points[i - 1].p)
    if (pts.length > 1) this.finish({ ...d, points: pts })
    else this.draft = null
  }

  private finish(d: Drawing) {
    this.draft = null
    this.placed = 0
    this.host.drawn(d)
  }

  /** Esc: drop what is being placed or measured. True when there was any. */
  cancel(): boolean {
    const had = !!(this.draft || this.measure)
    this.draft = null
    this.placed = 0
    this.measure = null
    this.paintOver()
    return had
  }

  // ----------------------------------------------------------------- view

  private setRange(uid: string, lo: number, hi: number) {
    const p = this.panes.find((q) => q.uid === uid)
    if (!p || !(hi > lo)) return
    p.auto = false
    p.lo = p.log ? Math.exp(lo) : lo
    p.hi = p.log ? Math.exp(hi) : hi
  }

  private clampRight(r: number) {
    const span = this.plotW / this.barW
    return clamp(r, Math.min(5, this.bars.length), this.bars.length + span * 0.85)
  }

  private zoomTo(barW: number, x: number) {
    // the bar under the pointer stays put; right of the newest one, that does
    const last = this.bars.length - 1
    if (last < this.right) x = clamp(this.xOf(last), 0, x)
    const at = this.idxAtX(x)
    this.barW = clamp(barW, MIN_BAR, MAX_BAR)
    this.right = this.clampRight(at + (this.plotW - x) / this.barW)
    this.tellRange()
    this.invalidate()
  }

  zoom(k: number) {
    this.zoomTo(this.barW * k, this.plotW)
  }

  pan(bars: number) {
    this.right = this.clampRight(this.right + bars)
    this.tellRange()
    this.invalidate()
  }

  resetView() {
    this.barW = DEFAULT_BAR
    this.right = this.bars.length - 1 + this.gap
    for (const p of this.panes) p.auto = true
    this.tellRange()
    this.invalidate()
  }

  autoScale() {
    for (const p of this.panes) p.auto = true
    this.invalidate()
  }

  /** The market's price, whatever the chart draws its candles as. */
  lastPrice(): number {
    const b = this.d?.bars
    return b?.[b.length - 1]?.c ?? 0
  }

  get isAuto() {
    return this.panes[0]?.auto ?? true
  }

  /** Show from one time to another. */
  showRange(from: number, to: number) {
    if (this.bars.length === 0) return
    const a = this.idxOfT(from)
    const b = Math.max(a + 5, this.idxOfT(to))
    this.barW = clamp(this.plotW / (b - a + 1), MIN_BAR, MAX_BAR)
    this.right = b + 0.5
    this.invalidate()
  }

  centerOn(t: number) {
    if (this.stale.data && this.d) {
      this.stale.data = false
      this.compute()
    }
    this.right = this.clampRight(this.idxOfT(t) + this.plotW / this.barW / 2)
    this.tellRange()
    this.invalidate()
  }

  timeRange(): [number, number] | null {
    return this.bars.length ? [this.tOfIdx(this.left), this.tOfIdx(this.right)] : null
  }

  /** From the layout: another chart moved, without echoing it back. */
  followRange(from: number, to: number) {
    this.quiet = true
    this.showRange(from, to)
    this.quiet = false
  }

  followCross(t: number | null, price: number | null) {
    this.ghost = t === null ? null : { t, price }
    if (this.d && this.bars.length) {
      this.paintOver()
      this.host.painted()
    }
  }

  private tellRange() {
    const r = this.timeRange()
    if (r && !this.quiet) this.host.range(r[0], r[1])
  }

  private tellCross() {
    const m = this.mouse
    const i = this.hoverIdx()
    if (!m || i === null || m.y >= this.h - AXIS_H) return this.host.cross(null, null)
    const p = this.paneAt(m.y)
    this.host.cross(this.tOfIdx(i), p?.uid === 'main' ? this.vAt(p, m.y) : null)
  }

  /** The chart as a picture, twice the size, with a title line. */
  snapshot(): HTMLCanvasElement {
    const k = 2
    const head = 30
    const out = document.createElement('canvas')
    out.width = this.w * k
    out.height = (this.h + head) * k
    const c = out.getContext('2d') as CanvasRenderingContext2D
    const { c: screen, look } = { c: this.c, look: this.d.look }
    c.scale(k, k)
    c.fillStyle = look.bg
    c.fillRect(0, 0, this.w, head)
    const last = this.bars[this.bars.length - 1]
    const names = this.computed.filter((x) => !this.isHidden(x.conf)).map((x) => indicatorTitle(x.conf, x.def))
    text(c, `${this.d.info.id}  ${this.d.interval}  ${last ? fmtDec(last.c, this.d.info.decimals) : ''}   ${names.join('  ')}`, 10, head / 2, look.text, 12)
    // painted anew at the size of the picture rather than scaled up
    c.translate(0, head)
    this.c = c
    const mouse = this.mouse
    this.mouse = null
    this.paint()
    this.c = screen
    this.mouse = mouse
    this.invalidate()
    return out
  }
}

/** Round steps (1, 2, 2.5, 5 × 10ⁿ) covering a range. */
export function niceTicks(lo: number, hi: number, want: number): number[] {
  const span = hi - lo
  if (!(span > 0) || !Number.isFinite(span)) return []
  const raw = span / want
  const mag = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map((k) => k * mag).find((s) => s >= raw) ?? raw
  const out: number[] = []
  const first = Math.ceil(lo / step)
  for (let k = first; k * step <= hi && out.length < 60; k++) out.push(k * step)
  return out
}

/** Black or white, whichever reads on `color`. */
function contrast(color: string): string {
  const m = /rgba?\((\d+)[ ,]+(\d+)[ ,]+(\d+)/.exec(alpha(color, 1))
  if (!m) return '#ffffff'
  const l = 0.299 * Number(m[1]) + 0.587 * Number(m[2]) + 0.114 * Number(m[3])
  return l > 150 ? '#0d0d0d' : '#ffffff'
}
