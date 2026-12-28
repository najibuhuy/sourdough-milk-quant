import type { Bar, InputValue, LineStyle } from '../pine/types'

export type { Bar, InputValue, LineStyle } from '../pine/types'

export type ChartType =
  | 'candles'
  | 'hollow'
  | 'heikin'
  | 'renko'
  | 'bars'
  | 'line'
  | 'area'
  | 'baseline'

export const CHART_TYPES: { key: ChartType; label: string }[] = [
  { key: 'candles', label: 'Candles' },
  { key: 'hollow', label: 'Hollow candles' },
  { key: 'heikin', label: 'Heikin Ashi' },
  { key: 'renko', label: 'Renko' },
  { key: 'bars', label: 'Bars' },
  { key: 'line', label: 'Line' },
  { key: 'area', label: 'Area' },
  { key: 'baseline', label: 'Baseline' },
]

/** One indicator on a chart, as it is saved. */
export interface IndicatorConf {
  uid: string
  /** key into the indicator registry: 'ma', 'pine:smc', 'user:<id>' */
  kind: string
  inputs: Record<string, InputValue>
  /** by plot id, over the script's own */
  colors?: Record<string, string>
  widths?: Record<string, number>
  dashes?: Record<string, LineStyle>
  /** plot / layer ids switched off */
  off?: string[]
  hidden?: boolean
  /** kept out of the price axis's auto scale */
  noScale?: boolean
  /** drawn under the candles */
  behind?: boolean
  /** intervals it does not show on */
  hideOn?: string[]
  /** titles of the script's alert conditions to tell of; '()' for its
   *  alert() calls */
  alerts?: string[]
  /** a pane's share of the chart's height */
  height?: number
}

export interface ScaleConf {
  log: boolean
  percent: boolean
  invert: boolean
}

/** One chart of the layout, as it is saved. */
export interface CellConf {
  id: string
  interval: string
  type: ChartType
  indicators: IndicatorConf[]
  compare: string[]
  scale: ScaleConf
}

/** A place on the chart that stays put across intervals: a time and a price. */
export interface Point {
  t: number
  p: number
}

export interface Level {
  v: number
  on: boolean
  color?: string
}

export interface DrawingStyle {
  color: string
  width: number
  dash: LineStyle
  /** background of closed shapes; '' for none */
  fill: string
  text: string
  fontSize: number
  extendL: boolean
  extendR: boolean
  levels?: Level[]
  /** long/short position: account size and the percent of it risked */
  account?: number
  risk?: number
  /** anchored VWAP: standard-deviation bands, 0 for none */
  bands?: number
  /** fixed-range volume profile rows */
  rows?: number
  showStats?: boolean
}

export interface Drawing {
  id: string
  kind: string
  points: Point[]
  style: DrawingStyle
  locked?: boolean
  hidden?: boolean
  /** uid of the indicator whose pane it is in; absent on the candles */
  pane?: string
}

export interface Replay {
  /** market being replayed; charts of it follow the clock */
  id: string
  /** nothing that had not closed by then is shown (ms) */
  clock: number
  playing: boolean
  /** bars a second */
  speed: number
}

/** What the backend says about a market. */
export interface MarketInfo {
  id: string
  code: string
  name: string
  exchange: string
  type: string
  currency: string
  tick: number
  decimals: number
  timezone: string
  session: string
  delay_secs: number
  live: boolean
  depth: boolean
  perp: boolean
}

export interface MarketHit {
  id: string
  code: string
  name: string
  exchange: string
  type: string
  delayed: boolean
}

export interface MarketQuote {
  id: string
  price: number
  prev_close: number | null
  change: number | null
  change_pct: number | null
  high: number | null
  low: number | null
  volume: number | null
  currency: string | null
  ts: number
  delay_secs: number
  error?: string
}

export type AlertOp = 'cross' | 'cross_up' | 'cross_down' | 'above' | 'below'
export interface AlertSide {
  kind: 'price' | 'change_pct' | 'rsi' | 'ema' | 'sma' | 'macd_hist' | 'volume' | 'rvol'
  period?: number
}
/** A drawn line: its price at one bar and what it adds (or, on a log scale,
 *  multiplies by) each bar after. */
export interface AlertLine {
  kind: 'line'
  t: number
  p: number
  step: number
  log: boolean
  until: number | null
}
export interface AlertCondition {
  left: AlertSide
  op: AlertOp
  value?: number
  right?: AlertSide | AlertLine
}
export interface MarketAlert {
  id: number
  market: string
  interval: string
  conditions: AlertCondition[]
  once: boolean
  active: boolean
  note: string
  /** the drawing it is on */
  drawing?: string | null
  expires_at: number | null
  created_at: number
  triggered_at: number | null
}

export type BarList = Bar[]
