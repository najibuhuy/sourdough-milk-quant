/** Contract between the Pine engine (src/pine) and the chart (src/chart).
 *  The engine is a TypeScript port of OpenBar's `work/pine` (MIT). It never
 *  touches the DOM or the network, so it runs the same in a page, a worker or
 *  a test. */

/** One candle. `t` is the open time in ms since the epoch. */
export interface Bar {
  t: number
  o: number
  h: number
  l: number
  c: number
  v: number
}

/** CSS colour (`#rrggbb` or `rgba(...)`), or null for "draw nothing here". */
export type Color = string | null

export interface PineError {
  message: string
  /** 1-based; 0 when the place is unknown */
  line: number
  col: number
}

// ---------------------------------------------------------------- inputs

export type InputKind =
  | 'int'
  | 'float'
  | 'bool'
  | 'string'
  | 'color'
  | 'source'
  | 'timeframe'
  | 'symbol'
  | 'session'
  | 'time'
  | 'enum'
  | 'text'

export type InputValue = number | boolean | string

export interface InputDef {
  /** stable id, by place: `in_0`, `in_1`… Saved settings are keyed by it. */
  id: string
  kind: InputKind
  title: string
  def: InputValue
  min?: number
  max?: number
  step?: number
  /** choices, when the input has them (enum values are their field names) */
  options?: { value: InputValue; label: string }[]
  tooltip?: string
  group?: string
  inline?: string
}

// ---------------------------------------------------------------- outputs

export type PlotStyle =
  | 'line'
  | 'linebr'
  | 'stepline'
  | 'stepline_diamond'
  | 'histogram'
  | 'columns'
  | 'area'
  | 'areabr'
  | 'circles'
  | 'cross'

export type LineStyle = 'solid' | 'dashed' | 'dotted'

/** What a script plots, known once it is compiled. */
export interface PlotDef {
  id: string
  title: string
  style: PlotStyle
  width: number
  /** the colour when it does not change from bar to bar */
  color: Color
  /** bars the plot is shifted to the right (negative: to the left) */
  offset: number
  histbase: number
  /** false for display.none: worked out (a fill may use it) but not drawn */
  visible: boolean
  /** force_overlay: drawn over the candles though the script has a pane */
  overlay?: boolean
}

/** A plot's values for a run, by bar: NaN where there is none. */
export interface PlotSeries {
  values: number[]
  /** by bar, when the colour changes; absent when PlotDef.color holds */
  colors?: Color[]
  /** PlotDef's offset, width and visible as this run's inputs have them; there
   *  they are the defaults' */
  offset?: number
  width?: number
  visible?: boolean
}

export type ShapeLocation = 'abovebar' | 'belowbar' | 'top' | 'bottom' | 'absolute'

/** One mark of plotshape / plotchar / plotarrow. */
export interface ShapeMark {
  bar: number
  /** the price, for location 'absolute'; a plotarrow's signed size */
  value: number
  color: Color
  textColor: Color
}

export interface ShapeSeries {
  id: string
  title: string
  kind: 'shape' | 'char' | 'arrow'
  /** triangleup, triangledown, arrowup, arrowdown, labelup, labeldown,
   *  circle, cross, xcross, diamond, flag, square; plotchar's character */
  shape: string
  text: string
  location: ShapeLocation
  size: 'tiny' | 'small' | 'normal' | 'large' | 'huge' | 'auto'
  offset: number
  marks: ShapeMark[]
  /** force_overlay */
  overlay?: boolean
}

export interface HlineDef {
  id: string
  title: string
  price: number
  color: Color
  style: LineStyle
  width: number
}

/** The space between two plots, or two hlines, by id. */
export interface FillSeries {
  id: string
  title: string
  a: string
  b: string
  color: Color
  colors?: Color[]
  /** a gradient fill, by bar: a colour at one value going over into another at
   *  a second one. `colors` then has the one half way. */
  gradient?: { top: number[]; bottom: number[]; topColor: Color[]; bottomColor: Color[] }
}

export interface PlotCandleSeries {
  id: string
  title: string
  kind: 'candle' | 'bar'
  o: number[]
  h: number[]
  l: number[]
  c: number[]
  color: Color[]
  wick: Color[]
  border: Color[]
  /** force_overlay */
  overlay?: boolean
}

/** A drawing's x: bar index, which may be negative or past the last bar.
 *  xloc.bar_time coordinates are already turned into (fractional) bar
 *  indices by the engine. */
export interface PineLine {
  x1: number
  y1: number
  x2: number
  y2: number
  color: Color
  width: number
  style: LineStyle
  arrow: 'none' | 'left' | 'right' | 'both'
  extend: 'none' | 'left' | 'right' | 'both'
  /** force_overlay: drawn over the candles though the script has a pane. So
   *  too for the other drawings. */
  overlay?: boolean
}

export interface PineLabel {
  x: number
  y: number
  text: string
  /** as in label.style_*: 'label_up', 'label_down', 'none', 'circle'… */
  style: string
  color: Color
  textColor: Color
  size: number | 'auto' | 'tiny' | 'small' | 'normal' | 'large' | 'huge'
  yloc: 'price' | 'abovebar' | 'belowbar'
  align: 'left' | 'center' | 'right'
  tooltip: string
  overlay?: boolean
}

export interface PineBox {
  left: number
  top: number
  right: number
  bottom: number
  bg: Color
  border: Color
  borderWidth: number
  borderStyle: LineStyle
  extend: 'none' | 'left' | 'right' | 'both'
  text: string
  textColor: Color
  textSize: number | 'auto' | 'tiny' | 'small' | 'normal' | 'large' | 'huge'
  halign: 'left' | 'center' | 'right'
  valign: 'top' | 'center' | 'bottom'
  overlay?: boolean
}

export interface PineLineFill {
  a: PineLine
  b: PineLine
  color: Color
}

export interface PinePolyline {
  points: { x: number; y: number }[]
  curved: boolean
  closed: boolean
  color: Color
  fill: Color
  style: LineStyle
  width: number
  arrow?: 'left' | 'right' | 'both'
  overlay?: boolean
}

export interface PineTableCell {
  col: number
  row: number
  /** cells it spans, 1 unless merged */
  colspan: number
  rowspan: number
  text: string
  color: Color
  bg: Color
  size: number | 'auto' | 'tiny' | 'small' | 'normal' | 'large' | 'huge'
  halign: 'left' | 'center' | 'right'
  valign: 'top' | 'center' | 'bottom'
  /** in % of the pane's, when the script sets it */
  width?: number
  height?: number
  tooltip?: string
}

export interface PineTable {
  /** 'top_right', 'middle_center', … */
  position: string
  bg: Color
  frame: Color
  frameWidth: number
  border: Color
  borderWidth: number
  cells: PineTableCell[]
  overlay?: boolean
}

export interface PineDrawings {
  lines: PineLine[]
  labels: PineLabel[]
  boxes: PineBox[]
  fills: PineLineFill[]
  polylines: PinePolyline[]
  tables: PineTable[]
}

export interface AlertCondDef {
  title: string
  message: string
}

export interface AlertCallFired {
  bar: number
  message: string
  /** alert.freq_once_per_bar_close */
  closeOnly: boolean
}

// ---------------------------------------------------------------- strategy

export interface StrategySettings {
  initialCapital: number
  /** 'fixed' | 'cash' | 'percent_of_equity' */
  qtyType: string
  qtyValue: number
  commissionType: string
  commissionValue: number
  slippage: number
  pyramiding: number
  currency: string
}

export interface StrategyTrade {
  /** 1 long, -1 short */
  side: 1 | -1
  entryBar: number
  entryTime: number
  entryPrice: number
  entryId: string
  /** the open trades of the last bar have no exit: exitBar is -1 */
  exitBar: number
  exitTime: number
  exitPrice: number
  exitId: string
  qty: number
  /** net of commission */
  profit: number
  profitPct: number
  commission: number
  runup: number
  drawdown: number
}

export interface StrategyFill {
  bar: number
  price: number
  side: 1 | -1
  /** true when it opens or adds, false when it closes */
  entry: boolean
  qty: number
  label: string
}

export interface StrategyReport {
  settings: StrategySettings
  trades: StrategyTrade[]
  open: StrategyTrade[]
  fills: StrategyFill[]
  /** equity by bar, open profit included */
  equity: number[]
  /** drawdown from the peak by bar, as a negative amount */
  drawdown: number[]
  netProfit: number
  netProfitPct: number
  grossProfit: number
  grossLoss: number
  /** Infinity with profits and no loss, NaN without trades */
  profitFactor: number
  maxDrawdown: number
  maxDrawdownPct: number
  totalTrades: number
  wins: number
  losses: number
  winRate: number
  avgTrade: number
  avgWin: number
  avgLoss: number
  largestWin: number
  largestLoss: number
  avgBars: number
  commissionPaid: number
  /** from bar returns, annualised by the bars a year really has */
  sharpe: number
  sortino: number
  /** the first bar's close to the last's, on the initial capital */
  buyHoldPct: number
}

// ---------------------------------------------------------------- compile + run

export interface Script {
  kind: 'indicator' | 'strategy'
  title: string
  shortTitle: string
  overlay: boolean
  /** 'price' | 'volume' | 'percent' | 'inherit' */
  format: string
  precision: number | null
  inputs: InputDef[]
  plots: PlotDef[]
  hlines: HlineDef[]
  alerts: AlertCondDef[]
  strategy: StrategySettings | null
  source: string
}

export type CompileResult =
  | { ok: true; script: Script; warnings: PineError[] }
  | { ok: false; errors: PineError[] }

/** Another series a script asks for with request.security. */
export interface SecurityNeed {
  /** as the script writes it, '' for the chart's own symbol */
  symbol: string
  /** the chart's interval form: '1m', '1h', '1d', '1w', '1M'… */
  interval: string
}

export interface RunEnv {
  /** by input id; what is missing takes its default */
  inputs?: Record<string, InputValue>
  /** e.g. 'BINANCE:BTCUSDT' */
  symbol: string
  /** '1m' '5m' '1h' '1d' '1w' '1M' or custom such as '90m', '2d' */
  interval: string
  /** smallest price step */
  mintick: number
  /** IANA zone of the exchange, 'UTC' for crypto */
  timezone: string
  /** 'crypto' | 'stock' | 'index' | 'forex' | 'futures' | 'commodity' */
  type: string
  currency: string
  description?: string
  /** false while the last bar is still forming */
  lastClosed?: boolean
  /** the chart's colours, for chart.bg_color / chart.fg_color */
  bg?: string
  fg?: string
  /** and its rising and falling ones, for the chart's own indicators */
  up?: string
  down?: string
  /** Series for request.security, or null while it is loading: the run then
   *  yields na for it and lists it in RunResult.needs. */
  security?: (need: SecurityNeed) => Bar[] | null
  /** backtest range, ms, inclusive; outside it no order is placed */
  from?: number
  to?: number
}

export interface RunResult {
  plots: PlotSeries[]
  shapes: ShapeSeries[]
  /** hlines whose price depends on inputs, resolved; same order as Script.hlines */
  hlines: HlineDef[]
  fills: FillSeries[]
  candles: PlotCandleSeries[]
  /** by bar; absent when the script has none */
  bgcolor?: Color[]
  /** that of bgcolor(force_overlay = true), over the candles */
  bgcolorOverlay?: Color[]
  barcolor?: Color[]
  drawings: PineDrawings
  /** by Script.alerts: the bars its condition was true on */
  alertBars: number[][]
  alertCalls: AlertCallFired[]
  logs: { bar: number; level: 'info' | 'warning' | 'error'; message: string }[]
  strategy: StrategyReport | null
  /** series it asked for that were not there yet */
  needs: SecurityNeed[]
  /** a runtime error, which stopped the script */
  error: PineError | null
}

/** Keeps a script's state between ticks, so that a new price only works the
 *  newest bar out again instead of the whole history. */
export interface Runner {
  readonly script: Script
  /** Bring the results up to `bars`. When only the last bar changed or bars
   *  were appended, only those are recomputed; anything else is a full run.
   *  The returned object may be the same one, updated in place. */
  update(bars: Bar[], env: RunEnv): RunResult
}

export interface BuiltinScript {
  /** file name in OpenBar's indicators folder, without .pine */
  key: string
  category: 'pattern' | 'average' | 'channel' | 'trend' | 'oscillator' | 'volatility' | 'volume' | 'strategy'
  /** more words the search finds it by */
  aliases: string
  source: string
}

// The engine's entry points, exported by src/pine/index.ts:
//   compile(source: string): CompileResult
//   createRunner(script: Script): Runner
//   BUILTIN_SCRIPTS: BuiltinScript[]
