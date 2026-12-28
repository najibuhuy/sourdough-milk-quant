// Pine Script engine, a TypeScript port of OpenBar's work/pine.
// MIT License, Copyright (c) 2026 margbug01. See LICENSE-OpenBar.

// What a run worked out, as the chart takes it (types.ts).

import {
  isOhlc, LocAboveBar, noBar, ShapeChar,
  type Label, type Machine, type Program, type Segment, type TableObj,
} from './core'
import { displayPane } from './decl'
import { enums, LineArrowBoth, LineArrowLeft, LineArrowRight, LineDashed, LineDotted } from './consts'
import { cssColor, isColor, nan, pack, truth } from './num'
import type { StrategyConfig } from './strategy'
import type {
  Color, FillSeries, HlineDef, LineStyle, PineBox, PineDrawings, PineLabel, PineLine, PineLineFill, PinePolyline, PineTable, PineTableCell,
  PlotCandleSeries, PlotDef, PlotSeries, PlotStyle, RunResult, ShapeLocation, ShapeMark, ShapeSeries, StrategyReport, StrategySettings, StrategyTrade,
} from './types'

/** The names of an enum's constants by their numbers, without the first
 *  prefix that matches. */
function names(...prefixes: string[]): string[] {
  const out: string[] = []
  for (const [name, [, code]] of Object.entries(enums)) {
    const p = prefixes.find((q) => name.startsWith(q))
    if (p !== undefined) out[code] ??= name.slice(p.length)
  }
  return out
}

const plotStyles: PlotStyle[] = [
  'line', 'linebr', 'stepline', 'histogram', 'columns', 'circles', 'cross', 'area', 'areabr', 'stepline', 'line', 'line', 'stepline_diamond',
]
const shapes = names('shape.')
const locations = names('location.') as ShapeLocation[]
const sizes = names('size.') as ShapeSeries['size'][]
const labelStyles = names('label.style_')
const extend = names('extend.') as PineLine['extend'][]
const positions = names('position.')
const align = ['left', 'center', 'right', 'top', 'bottom']

const lineStyle = (s: number): LineStyle => (s === LineDashed ? 'dashed' : s === LineDotted ? 'dotted' : 'solid')
const sizeOf = (n: number): PineLabel['size'] => (n >= 0 && n <= 5 ? (sizes[n] ?? 'auto') : n)
const arrowOf = (s: number): PineLine['arrow'] =>
  s === LineArrowLeft ? 'left' : s === LineArrowRight ? 'right' : s === LineArrowBoth ? 'both' : 'none'
const finite = (v: number) => (v - v === 0 ? v : nan)
const over = (overlay: boolean) => (overlay ? { overlay } : {})

export const plotID = (j: number) => `plot_${j}`
const hlineID = (j: number) => `hline_${j}`

/** The plots of a script but for its candles; m, where it has run once, tells
 *  what its inputs' defaults make of them. */
export function plotDefs(s: Program, m: Machine | null): PlotDef[] {
  const out: PlotDef[] = []
  s.plots.forEach((p, j) => {
    if (isOhlc(p)) return
    out.push({
      id: plotID(j),
      title: p.title,
      style: plotStyles[p.style] ?? 'line',
      width: m ? widthOf(m, j) : p.width,
      color: p.dynamic ? null : cssColor(p.color),
      offset: m ? m.plotOffset[j] : 0,
      histbase: p.histbase,
      visible: !p.hidden && (m === null || shown(m, `plot:${j}`)),
      ...over(p.overlay),
    })
  })
  return out
}

export function hlineDefs(s: Program, m: Machine | null): HlineDef[] {
  return s.hlines.map((h, j) => ({
    id: hlineID(j),
    title: h.title,
    price: m ? (m.hlinePrice[j] ?? nan) : nan,
    color: m === null ? cssColor(h.color) : shown(m, `hline:${j}`) ? cssColor(m.hlineColor[j] ?? h.color) : null,
    style: lineStyle(h.style),
    width: Math.max(h.width, 1),
  }))
}

/** Whether this run shows an item on its pane. */
function shown(m: Machine, key: string): boolean {
  const d = m.display.get(key)
  return d === undefined || (d & displayPane) !== 0
}

function widthOf(m: Machine, j: number): number {
  const w = m.plotWidth[j]
  return w >= 1 ? w : 1
}

/** The first bar an item is drawn on: of the newest show_last, else 0. */
function firstShown(m: Machine, key: string): number {
  const n = m.showLast.get(key)
  return n === undefined ? 0 : Math.max(m.n - n, 0)
}

/** Brings the colors by bar in out up to those of rows, none before first. */
function colorsOf(out: Color[], rows: Float64Array, n: number, from: number, first: number): Color[] {
  if (first > 0) from = 0
  out.length = n
  for (let i = from; i < n; i++) out[i] = i < first ? null : cssColor(rows[i])
  return out
}

function valuesOf(out: number[], rows: Float64Array, n: number, from: number): number[] {
  out.length = n
  for (let i = from; i < n; i++) {
    const v = rows[i]
    out[i] = v - v === 0 ? v : nan
  }
  return out
}

/** Colors by bar, moved off bars, onto those there are. */
function shifted(n: number, off: number, put: (at: number, i: number) => void) {
  for (let i = Math.max(0, -off), end = Math.min(n, n - off); i < end; i++) put(i + off, i)
}

/** color b over a, both packed. */
function blend(a: number, b: number): number {
  if (!isColor(a)) return b
  if (!isColor(b)) return a
  const [p, q] = [a >>> 0, b >>> 0]
  const pa = (p & 255) / 255
  const qa = (q & 255) / 255
  const alpha = qa + pa * (1 - qa)
  if (alpha === 0) return b
  const mix = (shift: number) => Math.round((((q >>> shift) & 255) * qa + ((p >>> shift) & 255) * pa * (1 - qa)) / alpha)
  return pack(mix(24), mix(16), mix(8), Math.round(alpha * 255))
}

/** The bars a run worked out, as the chart takes them, brought up to date by
 *  the bars that changed. */
export class Output {
  readonly result: RunResult
  private readonly s: Program

  constructor(s: Program) {
    this.s = s
    this.result = {
      plots: [], shapes: [], hlines: [], fills: [], candles: [], drawings: { lines: [], labels: [], boxes: [], fills: [], polylines: [], tables: [] },
      alertBars: s.alerts.map(() => []), alertCalls: [], logs: [], strategy: null, needs: [], error: null,
    }
  }

  /** Reads m's last run; what it says of the bars before m.from is as it was. */
  update(m: Machine) {
    const { s, result: r } = this
    const { n, from } = m
    this.plots(m)
    this.shapes(m)
    this.fills(m)
    r.hlines = hlineDefs(s, m)
    this.backgrounds(m)
    s.alerts.forEach((_, j) => {
      const bars = r.alertBars[j]
      while (bars.length > 0 && bars[bars.length - 1] >= from) bars.pop()
      for (let i = from; i < n; i++) if (m.alertVals[j][i] === 1) bars.push(i)
    })
    r.alertCalls = m.alertCalls.slice()
    r.logs = m.logs.slice()
    if (s.objects) r.drawings = drawings(m)
    r.strategy = report(m)
  }

  private plots(m: Machine) {
    const { s, result: r } = this
    const { n, from } = m
    let at = 0
    let candle = 0
    s.plots.forEach((p, j) => {
      const key = `plot:${j}`
      const first = firstShown(m, key)
      const visible = !p.hidden && shown(m, key)
      if (isOhlc(p)) {
        const rows = m.candles[j]!
        const c: PlotCandleSeries = (r.candles[candle++] ??= {
          id: plotID(j), title: p.title, kind: p.style === 10 ? 'candle' : 'bar', o: [], h: [], l: [], c: [], color: [], wick: [], border: [],
          ...over(p.overlay),
        })
        valuesOf(c.o, rows.open, n, from)
        valuesOf(c.h, rows.high, n, from)
        valuesOf(c.l, rows.low, n, from)
        valuesOf(c.c, m.plots[j], n, from)
        const start = visible ? first : n
        colorsOf(c.color, m.plotColors[j], n, from, start)
        colorsOf(c.wick, rows.wick, n, from, start)
        colorsOf(c.border, rows.border, n, from, start)
        return
      }
      const q: PlotSeries = (r.plots[at++] ??= { values: [] })
      valuesOf(q.values, m.plots[j], n, from)
      if (p.dynamic || first > 0) q.colors = colorsOf(q.colors ?? [], m.plotColors[j], n, q.colors ? from : 0, first)
      else delete q.colors
      q.offset = m.plotOffset[j]
      q.width = widthOf(m, j)
      q.visible = visible
    })
  }

  private shapes(m: Machine) {
    const { s, result: r } = this
    const { n, from } = m
    s.shapes.forEach((sh, j) => {
      const key = `shape:${j}`
      const first = shown(m, key) ? firstShown(m, key) : n
      const q: ShapeSeries = (r.shapes[j] ??= {
        id: `shape_${j}`, title: sh.title, kind: sh.arrow ? 'arrow' : sh.style === ShapeChar ? 'char' : 'shape',
        shape: sh.arrow ? 'arrowup' : sh.style === ShapeChar ? sh.char : (shapes[sh.style] ?? 'xcross'), text: sh.text,
        location: locations[sh.arrow ? LocAboveBar : sh.location] ?? 'abovebar', size: sizes[sh.size] ?? 'auto', offset: 0, marks: [],
        ...over(sh.overlay),
      })
      q.offset = m.shapeOff[j] ?? 0
      const { marks } = q
      if (first > 0) marks.length = 0
      while (marks.length > 0 && marks[marks.length - 1].bar >= from) marks.pop()
      const vals = m.shapeVals[j]
      const cols = m.shapeCols[j]
      const texts = m.shapeTextCols[j]
      const text = cssColor(sh.textColor)
      for (let i = first > 0 ? first : from; i < n; i++) {
        const v = vals[i]
        if (!truth(v)) continue
        const color = cssColor(cols[i])
        if (color === null) continue // na: the script leaves this bar unmarked
        const mark: ShapeMark = { bar: i, value: finite(v), color, textColor: cssColor(texts[i]) ?? text }
        marks.push(mark)
      }
    })
  }

  private fills(m: Machine) {
    const { s, result: r } = this
    const { n, from } = m
    s.fills.forEach((f, j) => {
      const key = `fill:${j}`
      const id = f.levels ? hlineID : plotID
      const q: FillSeries = (r.fills[j] ??= { id: `fill_${j}`, title: f.title, a: id(f.a), b: id(f.b), color: null })
      const visible = !f.hidden && shown(m, key)
      const first = visible ? firstShown(m, key) : n
      if (f.gradient) {
        const g = (q.gradient ??= { top: [], bottom: [], topColor: [], bottomColor: [] })
        valuesOf(g.top, m.fillTop[j], n, from)
        valuesOf(g.bottom, m.fillBottom[j], n, from)
        const mid = (q.colors ??= [])
        const start = first > 0 ? 0 : from
        for (const c of [mid, g.topColor, g.bottomColor]) c.length = n
        for (let i = start; i < n; i++) {
          // One end that is na is the other's color, clear.
          let a = i < first ? nan : m.fillTopColor[j][i]
          let b = i < first ? nan : m.fillBottomColor[j][i]
          if (!isColor(a)) a = isColor(b) ? Math.floor(b / 256) * 256 : nan
          if (!isColor(b)) b = isColor(a) ? Math.floor(a / 256) * 256 : nan
          g.topColor[i] = clearColor(a)
          g.bottomColor[i] = clearColor(b)
          mid[i] = cssColor(between(a, b))
        }
        return
      }
      const cols = m.fillColors[j]
      if (f.levels) {
        // The whole pane between them, in the color it has now.
        let i = n - 1
        while (i > 0 && cols[i] !== cols[i]) i--
        q.color = visible && i >= 0 ? cssColor(cols[i]) : null
        return
      }
      q.colors = colorsOf(q.colors ?? [], cols, n, from, first)
    })
  }

  private backgrounds(m: Machine) {
    const { s, result: r } = this
    const { n } = m
    // Several backgrounds go one over the other; of bar colors, the last one a
    // bar has counts.
    const main: number[] = new Array<number>(n).fill(nan)
    const layer = (overlay: boolean): Color[] | undefined => {
      if (!s.bgs.some((b) => b.overlay === overlay)) return undefined
      main.fill(nan)
      s.bgs.forEach((b, j) => {
        const key = `bg:${j}`
        if (b.overlay !== overlay || !shown(m, key)) return
        const first = firstShown(m, key)
        const cols = m.bgColors[j]
        shifted(n, m.bgOff[j] ?? 0, (at, i) => {
          if (i >= first && cols[i] === cols[i]) main[at] = blend(main[at], cols[i])
        })
      })
      return main.map(cssColor)
    }
    if (s.bgs.length > 0) {
      const pane = layer(false)
      const forced = layer(true)
      if (pane) r.bgcolor = pane
      if (forced) r.bgcolorOverlay = forced
    }
    if (s.barcolors.length > 0) {
      const out: Color[] = new Array<Color>(n).fill(null)
      s.barcolors.forEach((_, j) => {
        const key = `barcolor:${j}`
        if (!shown(m, key)) return
        const first = firstShown(m, key)
        const cols = m.barColors[j]
        shifted(n, m.barColorOff[j] ?? 0, (at, i) => {
          if (i >= first) out[at] = cssColor(cols[i]) ?? out[at]
        })
      })
      r.barcolor = out
    }
  }
}

/** A color that may be wholly clear, for the end of a gradient. */
function clearColor(v: number): Color {
  if (!isColor(v)) return null
  const u = v >>> 0
  return (u & 255) === 0 ? `rgba(${u >>> 24},${(u >>> 16) & 255},${(u >>> 8) & 255},0)` : cssColor(u)
}

/** The color half way between two. */
function between(a: number, b: number): number {
  if (!isColor(a) || !isColor(b)) return nan
  const mid = (shift: number) => Math.round((((a >>> shift) & 255) + ((b >>> shift) & 255)) / 2)
  return pack(mid(24), mid(16), mid(8), mid(0))
}

// ---------------------------------------------------------------- drawings

function lineOf(l: Segment): PineLine {
  return {
    x1: l.x1, y1: l.y1, x2: l.x2, y2: l.y2, color: cssColor(l.color), width: Math.max(l.width, 1), style: lineStyle(l.style), arrow: arrowOf(l.style),
    extend: extend[l.extend] ?? 'none', ...over(l.overlay),
  }
}

const placed = (...xs: number[]) => xs.every((x) => x - x === 0 && x !== noBar)

function labelOf(l: Label): PineLabel {
  return {
    x: l.x, y: l.y, text: l.text, style: labelStyles[l.style] ?? 'label_down', color: cssColor(l.color), textColor: cssColor(l.textColor),
    size: sizeOf(l.size), yloc: locations[l.yloc] === 'abovebar' ? 'abovebar' : locations[l.yloc] === 'belowbar' ? 'belowbar' : 'price',
    align: (align[l.align] ?? 'center') as PineLabel['align'], tooltip: l.tooltip, ...over(l.overlay),
  }
}

function drawings(m: Machine): PineDrawings {
  const o = m.obj
  const lines: PineLine[] = []
  for (const l of o.lines.list()) if (placed(l.x1, l.x2, l.y1, l.y2)) lines.push(lineOf(l))
  const labels: PineLabel[] = []
  for (const l of o.labels.list()) if (placed(l.x) && (l.y === l.y || locations[l.yloc] !== 'absolute')) labels.push(labelOf(l))
  const boxes: PineBox[] = []
  for (const b of o.boxes.list()) {
    if (!placed(b.left, b.right, b.top, b.bottom)) continue
    boxes.push({
      left: b.left, top: b.top, right: b.right, bottom: b.bottom, bg: cssColor(b.bg), border: cssColor(b.border), borderWidth: Math.max(b.borderWidth, 0),
      borderStyle: lineStyle(b.borderStyle), extend: extend[b.extend] ?? 'none', text: b.text, textColor: cssColor(b.textColor),
      textSize: sizeOf(b.textSize), halign: (align[b.halign] ?? 'center') as PineBox['halign'],
      valign: vertical(b.valign), ...over(b.overlay),
    })
  }
  const fills: PineLineFill[] = []
  for (const id of o.fills.order) {
    const f = o.liveFill(id)
    if (f === undefined) continue
    const a = o.lines.get(f.first)!
    const b = o.lines.get(f.second)!
    if (placed(a.x1, a.x2, a.y1, a.y2, b.x1, b.x2, b.y1, b.y2)) fills.push({ a: lineOf(a), b: lineOf(b), color: cssColor(f.color) })
  }
  const polylines: PinePolyline[] = []
  for (const p of o.polylines.list()) {
    const points = p.points
      .map((q) => ({ x: m.pointBar(q, p.xloc), y: q.price }))
      .filter((q) => placed(q.x, q.y))
    if (points.length < 2) continue
    const arrow = arrowOf(p.lineStyle)
    polylines.push({
      points, curved: p.curved, closed: p.closed, color: cssColor(p.lineColor), fill: cssColor(p.fillColor), style: lineStyle(p.lineStyle),
      width: Math.max(p.lineWidth, 1), ...(arrow === 'none' ? {} : { arrow }), ...over(p.overlay),
    })
  }
  return { lines, labels, boxes, fills, polylines, tables: o.tables.list().map(tableOf) }
}

function vertical(a: number): PineBox['valign'] {
  const v = align[a]
  return v === 'top' || v === 'bottom' ? v : 'center'
}

function tableOf(t: TableObj): PineTable {
  const cells: PineTableCell[] = []
  t.cells.forEach((c, i) => {
    const col = i % t.cols
    const row = Math.floor(i / t.cols)
    const merge = t.merges.find((g) => col >= g.col0 && col <= g.col1 && row >= g.row0 && row <= g.row1)
    if (merge ? merge.col0 !== col || merge.row0 !== row : !c.set) return
    cells.push({
      col, row, colspan: merge ? merge.col1 - merge.col0 + 1 : 1, rowspan: merge ? merge.row1 - merge.row0 + 1 : 1, text: c.set ? c.text : '',
      color: c.set ? cssColor(c.textColor) : null, bg: c.set ? cssColor(c.bg) : null, size: sizeOf(c.set ? c.textSize : 0),
      halign: (align[c.set ? c.halign : 1] ?? 'center') as PineTableCell['halign'], valign: vertical(c.set ? c.valign : 1),
      ...(c.width > 0 ? { width: c.width } : {}), ...(c.height > 0 ? { height: c.height } : {}), ...(c.tooltip !== '' ? { tooltip: c.tooltip } : {}),
    })
  })
  return {
    position: positions[t.position] ?? 'top_right', bg: cssColor(t.bg), frame: cssColor(t.frame), frameWidth: t.frameWidth, border: cssColor(t.border),
    borderWidth: t.borderWidth, cells, ...over(t.overlay),
  }
}

// ---------------------------------------------------------------- strategy

export function settingsOf(c: StrategyConfig, currency: string): StrategySettings {
  return {
    initialCapital: c.initialCapital, qtyType: c.qtyType, qtyValue: c.qtyValue, commissionType: c.commissionType, commissionValue: c.commissionValue,
    slippage: c.slippage, pyramiding: c.pyramiding, currency: c.currency || currency,
  }
}

function report(m: Machine): StrategyReport | null {
  const st = m.strat
  const r = m.strategy
  if (st === null || r === null) return null
  const { n } = m
  const lastBar = Math.min(Math.max(r.lastBar, 0), n - 1)
  const lastPrice = n > 0 ? m.C[lastBar] : nan
  let fees = 0
  let bars = 0
  let largestWin = 0
  let largestLoss = 0
  const trades = st.trades.map((t): StrategyTrade => {
    fees += t.fee
    bars += t.exitBar - t.entryBar
    largestWin = Math.max(largestWin, t.pnl)
    largestLoss = Math.min(largestLoss, t.pnl)
    return {
      side: t.side > 0 ? 1 : -1, entryBar: t.entryBar, entryTime: t.entryTime, entryPrice: t.entry, entryId: t.entryId, exitBar: t.exitBar,
      exitTime: t.exitTime, exitPrice: t.exit, exitId: t.exitId, qty: t.qty, profit: t.pnl, profitPct: t.returnPct, commission: t.fee, runup: t.runup,
      drawdown: t.drawdown,
    }
  })
  const open = st.lots.map((l): StrategyTrade => {
    fees += l.entryFee
    const profit = (lastPrice - l.entryPrice) * st.posSide * l.qty - l.entryFee
    const cost = l.entryPrice * l.qty
    return {
      side: st.posSide > 0 ? 1 : -1, entryBar: l.entryBar, entryTime: l.entryTime, entryPrice: l.entryPrice, entryId: l.entryId, exitBar: -1, exitTime: 0,
      exitPrice: lastPrice, exitId: '', qty: l.qty, profit, profitPct: cost > 0 ? (profit / cost) * 100 : 0, commission: l.entryFee,
      runup: (l.best - l.entryPrice) * st.posSide * l.qty, drawdown: (l.entryPrice - l.worst) * st.posSide * l.qty,
    }
  })
  const equity = Array.from(st.equityCurve.subarray(0, n))
  let peak = r.initialCapital
  const drawdown = equity.map((v) => {
    if (v > peak) peak = v
    return v - peak
  })
  const total = trades.length
  const first = Math.min(Math.max(m.env.tradeFrom, 0), Math.max(n - 1, 0))
  return {
    settings: settingsOf(st.cfg, m.env.currency), trades, open,
    // what was traded: closing a long sells
    fills: st.signals.map((f) => ({ bar: f.bar, price: f.price, side: f.side > 0 === f.entry ? 1 : -1, entry: f.entry, qty: f.qty, label: f.comment || f.id })),
    equity, drawdown, netProfit: r.netProfit, netProfitPct: r.netProfitPct, grossProfit: r.grossProfit, grossLoss: r.grossLoss,
    profitFactor: total === 0 ? nan : r.profitFactor, maxDrawdown: r.maxDrawdown, maxDrawdownPct: r.maxDrawdownPct, totalTrades: total,
    wins: r.winningTrades, losses: r.losingTrades, winRate: total === 0 ? nan : r.winRate, avgTrade: total === 0 ? nan : r.avgTrade,
    avgWin: r.winningTrades === 0 ? nan : r.avgWin, avgLoss: r.losingTrades === 0 ? nan : r.avgLoss, largestWin, largestLoss,
    avgBars: total === 0 ? nan : bars / total, commissionPaid: fees, sharpe: r.sharpe, sortino: r.sortino,
    buyHoldPct: n > 0 && m.C[first] > 0 ? (lastPrice / m.C[first] - 1) * 100 : 0,
  }
}
