import type {
  Color, InputDef, InputValue, PlotDef, PlotStyle, RunEnv, Runner, RunResult, Script,
} from '../pine/types'
import type { Bar } from './types'

/** The indicators written natively: the ones most charts carry, so they cost
 *  nothing. Their maths follows OpenBar's indicator.go (TradingView's seeds:
 *  an EMA starts from the SMA of its first n values). They describe themselves
 *  as a Pine `Script` does, so the chart and the settings dialog treat both
 *  the same. */

const N = NaN
export const UP = '#26a69a'
export const DOWN = '#ef5350'

const filled = (n: number) => new Array<number>(n).fill(N)

export function smaOf(v: number[], n: number): number[] {
  const out = filled(v.length)
  let sum = 0
  let bad = 0
  for (let i = 0; i < v.length; i++) {
    if (Number.isNaN(v[i])) bad++
    else sum += v[i]
    if (i >= n) {
      if (Number.isNaN(v[i - n])) bad--
      else sum -= v[i - n]
    }
    if (i >= n - 1 && bad === 0) out[i] = sum / n
  }
  return out
}

/** Exponential smoothing seeded by the SMA of the first n values there are. */
export function smoothed(v: number[], n: number, alpha: number): number[] {
  const out = filled(v.length)
  let prev = N
  let sum = 0
  let seen = 0
  for (let i = 0; i < v.length; i++) {
    if (Number.isNaN(v[i])) continue
    if (Number.isNaN(prev)) {
      sum += v[i]
      if (++seen < n) continue
      prev = sum / n
    } else {
      prev = alpha * v[i] + (1 - alpha) * prev
    }
    out[i] = prev
  }
  return out
}

export const emaOf = (v: number[], n: number) => smoothed(v, n, 2 / (n + 1))
export const rmaOf = (v: number[], n: number) => smoothed(v, n, 1 / n)

export function rsiOf(v: number[], n: number): number[] {
  const rise = v.map((x, i) => (i ? Math.max(x - v[i - 1], 0) : N))
  const fall = v.map((x, i) => (i ? Math.max(v[i - 1] - x, 0) : N))
  const up = rmaOf(rise, n)
  const down = rmaOf(fall, n)
  return up.map((u, i) =>
    Number.isNaN(u) ? N : down[i] === 0 ? 100 : u === 0 ? 0 : 100 - 100 / (1 + u / down[i]),
  )
}

function bollOf(v: number[], n: number, mult: number) {
  const mid = smaOf(v, n)
  const up = filled(v.length)
  const low = filled(v.length)
  for (let i = n - 1; i < v.length; i++) {
    let s = 0
    for (let k = i - n + 1; k <= i; k++) s += (v[k] - mid[i]) ** 2
    const d = mult * Math.sqrt(s / n)
    up[i] = mid[i] + d
    low[i] = mid[i] - d
  }
  return { mid, up, low }
}

const SOURCES: Record<string, (b: Bar) => number> = {
  close: (b) => b.c,
  open: (b) => b.o,
  high: (b) => b.h,
  low: (b) => b.l,
  hl2: (b) => (b.h + b.l) / 2,
  hlc3: (b) => (b.h + b.l + b.c) / 3,
  ohlc4: (b) => (b.o + b.h + b.l + b.c) / 4,
}

// ------------------------------------------------------------ definitions

export type Special =
  | 'vpvr' | 'footprint' | 'oi' | 'delta' | 'cvd'
  // recorded while they are on a chart (live.ts)
  | 'bigtrades' | 'micro' | 'obi' | 'heatmap' | 'spcvd' | 'liq' | 'liqmap'

/** Drawn under the candles. */
export const UNDER = new Set<Special | undefined>(['vpvr', 'heatmap', 'liqmap'])

export interface NativeDef {
  key: string
  short: string
  name: string
  category: string
  aliases: string
  script: Script
  /** drawn by the chart itself, or fed by data beyond the bars */
  special?: Special
  calc: (bars: Bar[], inp: Record<string, InputValue>) => Partial<RunResult>
}

const int = (id: string, title: string, def: number, min = 1, max = 1000): InputDef => ({
  id, kind: 'int', title, def, min, max, step: 1,
})
const num = (id: string, title: string, def: number, min: number, max: number, step: number): InputDef => ({
  id, kind: 'float', title, def, min, max, step,
})
const bool = (id: string, title: string, def: boolean): InputDef => ({ id, kind: 'bool', title, def })
const source: InputDef = {
  id: 'src', kind: 'source', title: 'Source', def: 'close',
  options: Object.keys(SOURCES).map((k) => ({ value: k, label: k })),
}

const plot = (id: string, title: string, color: string, style: PlotStyle = 'line', width = 1.5): PlotDef => ({
  id, title, color, style, width, offset: 0, histbase: 0, visible: true,
})

function script(
  title: string, short: string, overlay: boolean, inputs: InputDef[], plots: PlotDef[],
  extra: Partial<Script> = {},
): Script {
  return {
    kind: 'indicator', title, shortTitle: short, overlay, format: overlay ? 'price' : 'inherit',
    precision: null, inputs, plots, hlines: [], alerts: [], strategy: null, source: '', ...extra,
  }
}

const levels = (hi: number, lo: number) => [
  { id: 'hi', title: 'Upper level', price: hi, color: '#787b86', style: 'dashed' as const, width: 1 },
  { id: 'lo', title: 'Lower level', price: lo, color: '#787b86', style: 'dashed' as const, width: 1 },
]

const nOf = (inp: Record<string, InputValue>, id: string) => Number(inp[id])
const srcOf = (bars: Bar[], inp: Record<string, InputValue>) =>
  bars.map(SOURCES[String(inp.src)] ?? SOURCES.close)

const volumeColumns = (id: string, title: string, short: string, name: string, of: (b: Bar) => number): NativeDef => ({
  key: id, short, name, category: 'volume', aliases: title,
  script: script(
    name, short, false, [int('ma', 'MA length', 20, 0, 500)],
    [plot('v', title, UP, 'columns'), plot('ma', 'MA', '#2962ff')],
    { format: 'volume' },
  ),
  calc: (bars, inp) => {
    const v = bars.map(of)
    const n = nOf(inp, 'ma')
    return {
      plots: [
        { values: v, colors: bars.map((b): Color => (b.c >= b.o ? UP : DOWN)) },
        { values: n > 0 ? smaOf(v, n) : filled(v.length) },
      ],
    }
  },
})

export const NATIVE: NativeDef[] = [
  {
    key: 'ma', short: 'MA', name: 'Moving Average', category: 'average', aliases: 'SMA simple',
    script: script('Moving Average', 'MA', true, [int('len', 'Length', 20), source], [plot('ma', 'MA', '#f0b90b')]),
    calc: (bars, inp) => ({ plots: [{ values: smaOf(srcOf(bars, inp), nOf(inp, 'len')) }] }),
  },
  {
    key: 'ema', short: 'EMA', name: 'Exponential Moving Average', category: 'average', aliases: 'average',
    script: script('Exponential Moving Average', 'EMA', true, [int('len', 'Length', 21), source], [plot('ema', 'EMA', '#3987e5')]),
    calc: (bars, inp) => ({ plots: [{ values: emaOf(srcOf(bars, inp), nOf(inp, 'len')) }] }),
  },
  {
    key: 'boll', short: 'BB', name: 'Bollinger Bands', category: 'channel', aliases: 'BOLL bands volatility',
    script: script(
      'Bollinger Bands', 'BB', true,
      [int('len', 'Length', 20, 1, 500), num('mult', 'Multiplier', 2, 0.1, 10, 0.1), source],
      [plot('mid', 'Basis', '#ff6d00'), plot('up', 'Upper', '#2962ff'), plot('low', 'Lower', '#2962ff')],
    ),
    calc: (bars, inp) => {
      const b = bollOf(srcOf(bars, inp), nOf(inp, 'len'), nOf(inp, 'mult'))
      return {
        plots: [{ values: b.mid }, { values: b.up }, { values: b.low }],
        fills: [{ id: 'fill', title: 'Background', a: 'up', b: 'low', color: 'rgba(41,98,255,0.07)' }],
      }
    },
  },
  {
    key: 'macd', short: 'MACD', name: 'MACD', category: 'oscillator', aliases: 'moving average convergence divergence',
    script: script(
      'MACD', 'MACD', false,
      [int('fast', 'Fast', 12, 1, 500), int('slow', 'Slow', 26, 1, 500), int('sig', 'Signal', 9, 1, 500), source],
      [plot('hist', 'Histogram', UP, 'columns'), plot('dif', 'MACD', '#2962ff'), plot('dea', 'Signal', '#ff6d00')],
      { hlines: [{ id: 'zero', title: 'Zero', price: 0, color: '#787b86', style: 'dashed', width: 1 }] },
    ),
    calc: (bars, inp) => {
      const v = srcOf(bars, inp)
      const slow = emaOf(v, nOf(inp, 'slow'))
      const dif = emaOf(v, nOf(inp, 'fast')).map((f, i) => f - slow[i])
      const dea = emaOf(dif, nOf(inp, 'sig'))
      const hist = dif.map((d, i) => d - dea[i])
      // paler while it shrinks, as TradingView's
      const colors = hist.map((h, i): Color => {
        const grow = i === 0 || Math.abs(h) >= Math.abs(hist[i - 1])
        return h >= 0 ? (grow ? '#26a69a' : '#b2dfdb') : grow ? '#ef5350' : '#fccbcd'
      })
      return { plots: [{ values: hist, colors }, { values: dif }, { values: dea }] }
    },
  },
  {
    key: 'rsi', short: 'RSI', name: 'Relative Strength Index', category: 'oscillator', aliases: 'wilder',
    script: script(
      'Relative Strength Index', 'RSI', false,
      [int('len', 'Length', 14, 1, 500), num('hi', 'Overbought', 70, 0, 100, 1), num('lo', 'Oversold', 30, 0, 100, 1), source],
      [plot('rsi', 'RSI', '#7e57c2')],
      { hlines: levels(70, 30), precision: 2 },
    ),
    calc: (bars, inp) => ({
      plots: [{ values: rsiOf(srcOf(bars, inp), nOf(inp, 'len')) }],
      hlines: levels(nOf(inp, 'hi'), nOf(inp, 'lo')),
      fills: [{ id: 'band', title: 'Band', a: 'hi', b: 'lo', color: 'rgba(126,87,194,0.08)' }],
    }),
  },
  {
    key: 'kdj', short: 'KDJ', name: 'KDJ Stochastic', category: 'oscillator', aliases: 'stochastic',
    script: script(
      'KDJ Stochastic', 'KDJ', false,
      [int('len', 'Length', 9, 1, 500), int('k', 'K smoothing', 3, 1, 100), int('d', 'D smoothing', 3, 1, 100),
        num('hi', 'Overbought', 80, 0, 100, 1), num('lo', 'Oversold', 20, 0, 100, 1)],
      [plot('k', 'K', '#2962ff'), plot('d', 'D', '#ff9800'), plot('j', 'J', '#e040fb')],
      { hlines: levels(80, 20), precision: 2 },
    ),
    calc: (bars, inp) => {
      const n = nOf(inp, 'len')
      const m1 = nOf(inp, 'k')
      const m2 = nOf(inp, 'd')
      const k = filled(bars.length)
      const d = filled(bars.length)
      const j = filled(bars.length)
      for (let i = n - 1; i < bars.length; i++) {
        let hh = -Infinity
        let ll = Infinity
        for (let x = i - n + 1; x <= i; x++) {
          if (bars[x].h > hh) hh = bars[x].h
          if (bars[x].l < ll) ll = bars[x].l
        }
        const rsv = hh > ll ? (100 * (bars[i].c - ll)) / (hh - ll) : 50
        // K and D start from 0, the TradingView community's convention
        const pk = i > 0 && !Number.isNaN(k[i - 1]) ? k[i - 1] : 0
        const pd = i > 0 && !Number.isNaN(d[i - 1]) ? d[i - 1] : 0
        k[i] = (rsv + (m1 - 1) * pk) / m1
        d[i] = (k[i] + (m2 - 1) * pd) / m2
        j[i] = 3 * k[i] - 2 * d[i]
      }
      return { plots: [{ values: k }, { values: d }, { values: j }], hlines: levels(nOf(inp, 'hi'), nOf(inp, 'lo')) }
    },
  },
  volumeColumns('vol', 'Volume', 'VOL', 'Volume', (b) => b.v),
  volumeColumns('amo', 'Turnover', 'AMO', 'Turnover (estimated)', (b) => (b.v * (b.h + b.l + b.c)) / 3),
  {
    key: 'vpvr', short: 'VPVR', name: 'Visible Range Volume Profile', category: 'volume',
    aliases: 'volume profile POC VAH VAL value area', special: 'vpvr',
    script: script(
      'Visible Range Volume Profile', 'VPVR', true,
      [int('rows', 'Rows', 24, 10, 120), int('va', 'Value area %', 70, 10, 100), int('width', 'Width %', 30, 10, 60), bool('showVa', 'Show value area', true)],
      [{ ...plot('up', 'Up volume', UP, 'columns'), visible: false }, { ...plot('down', 'Down volume', DOWN, 'columns'), visible: false },
        { ...plot('poc', 'POC', '#ff9800', 'line', 2), visible: false }, { ...plot('va', 'Value area', '#2962ff'), visible: false }],
    ),
    calc: () => ({}),
  },
  {
    key: 'footprint', short: 'Footprint', name: 'Footprint (buy × sell by price)', category: 'orderflow',
    aliases: 'order flow delta imbalance bid ask', special: 'footprint',
    script: script('Footprint', 'Footprint', true, [int('bars', 'Bars', 30, 5, 100), num('ratio', 'Imbalance ratio', 3, 1.5, 20, 0.5)], []),
    calc: () => ({}),
  },
  {
    key: 'delta', short: 'Delta', name: 'Volume Delta', category: 'orderflow', aliases: 'order flow buy sell taker', special: 'delta',
    script: script('Volume Delta', 'Delta', false, [int('bars', 'Bars', 60, 5, 100)], [plot('delta', 'Delta', UP, 'columns')], { format: 'volume' }),
    calc: () => ({}),
  },
  {
    key: 'cvd', short: 'CVD', name: 'Cumulative Volume Delta', category: 'orderflow', aliases: 'order flow buy sell taker', special: 'cvd',
    script: script('Cumulative Volume Delta', 'CVD', false, [int('bars', 'Bars', 60, 5, 100)], [plot('cvd', 'CVD', '#3987e5')], { format: 'volume' }),
    calc: () => ({}),
  },
  {
    key: 'oi', short: 'OI', name: 'Open Interest', category: 'orderflow', aliases: 'perpetual futures derivatives', special: 'oi',
    script: script('Open Interest', 'OI', false, [], [plot('oi', 'Open interest', '#f0b90b')], { format: 'volume' }),
    calc: () => ({}),
  },
  {
    key: 'volz', short: 'VolZ', name: 'Volume Anomaly (z-score)', category: 'orderflow', aliases: 'order flow standard deviation unusual volume',
    script: script(
      'Volume Anomaly', 'VolZ', false, [int('len', 'Length', 20, 2, 500), num('hi', 'Unusual from', 3, 0, 20, 0.5)],
      [plot('z', 'Z-score', '#787b86', 'columns')], { precision: 2 },
    ),
    calc: (bars, inp) => {
      const values = volumeZ(bars, nOf(inp, 'len'))
      return { plots: [{ values, colors: values.map((z): Color => (z >= nOf(inp, 'hi') ? '#ff9800' : '#787b86')) }] }
    },
  },
  {
    key: 'bigtrades', short: 'Big trades', name: 'Big Trades', category: 'orderflow', aliases: 'order flow whale bubbles large', special: 'bigtrades',
    script: script('Big Trades', 'Big trades', true, [num('ratio', 'Average trades it takes', 5, 1, 1000, 0.5)], []),
    calc: () => ({}),
  },
  {
    key: 'obi', short: 'OBI', name: 'Order Book Imbalance', category: 'orderflow', aliases: 'order flow bids asks depth', special: 'obi',
    script: script('Order Book Imbalance', 'OBI', false, [], [plot('obi', 'Bids against asks', UP, 'columns')], { precision: 3 }),
    calc: () => ({}),
  },
  {
    key: 'heatmap', short: 'Book heatmap', name: 'Order Book Heatmap', category: 'orderflow', aliases: 'order flow liquidity bookmap depth walls', special: 'heatmap',
    script: script('Order Book Heatmap', 'Book heatmap', true, [], []),
    calc: () => ({}),
  },
  {
    key: 'spcvd', short: 'Spot/Perp CVD', name: 'Spot against Perpetual CVD', category: 'orderflow', aliases: 'order flow futures lead', special: 'spcvd',
    script: script('Spot against Perpetual CVD', 'Spot/Perp CVD', false, [], [plot('spot', 'Spot', '#f0b90b'), plot('perp', 'Perpetual', '#3987e5')], { format: 'volume' }),
    calc: () => ({}),
  },
  {
    key: 'micro', short: 'Absorption', name: 'Absorption and Icebergs (experimental)', category: 'orderflow', aliases: 'order flow microstructure hidden orders', special: 'micro',
    script: script('Absorption and Icebergs', 'Absorption', true, [bool('tell', 'Tell me when one is found', false)], []),
    calc: () => ({}),
  },
  {
    key: 'liq', short: 'Liquidations', name: 'Liquidations', category: 'orderflow', aliases: 'perpetual futures forced orders derivatives', special: 'liq',
    script: script(
      'Liquidations', 'Liquidations', false,
      [num('bubble', 'Mark on the candles from (USD)', 0, 0, 1e9, 1000), num('tell', 'Tell me from (USD), 0 for never', 0, 0, 1e9, 1000)],
      [plot('shorts', 'Shorts', UP, 'columns'), plot('longs', 'Longs', DOWN, 'columns')], { format: 'volume' },
    ),
    calc: () => ({}),
  },
  {
    key: 'liqmap', short: 'Liq. map', name: 'Liquidation Map (estimate)', category: 'orderflow', aliases: 'perpetual futures liquidation heatmap levels leverage', special: 'liqmap',
    script: script(
      'Liquidation Map', 'Liq. map', true,
      [{ id: 'window', kind: 'string', title: 'Positions opened in the last', def: '24h', options: ['12h', '24h', '3d', '7d'].map((v) => ({ value: v, label: v })) }], [],
    ),
    calc: () => ({}),
  },
]

/** Each bar's volume against the bars before it, in their standard
 *  deviations. */
export function volumeZ(bars: Bar[], len: number): number[] {
  const out = filled(bars.length)
  const least = Math.max(2, Math.min(len, 10))
  for (let i = 0; i < bars.length; i++) {
    const n = Math.min(i, len)
    if (n < least) continue
    let sum = 0
    for (let k = i - n; k < i; k++) sum += bars[k].v
    const mean = sum / n
    let sq = 0
    for (let k = i - n; k < i; k++) sq += (bars[k].v - mean) ** 2
    const sd = Math.sqrt(sq / (n - 1))
    out[i] = sd > 0 ? (bars[i].v - mean) / sd : 0
  }
  return out
}

export const emptyResult = (): RunResult => ({
  plots: [], shapes: [], hlines: [], fills: [], candles: [],
  drawings: { lines: [], labels: [], boxes: [], fills: [], polylines: [], tables: [] },
  alertBars: [], alertCalls: [], logs: [], strategy: null, needs: [], error: null,
})

/** A native indicator behind the interface a compiled Pine script has. */
export function nativeRunner(def: NativeDef): Runner {
  return {
    script: def.script,
    update(bars: Bar[], env: RunEnv): RunResult {
      const inp: Record<string, InputValue> = {}
      for (const i of def.script.inputs) inp[i.id] = env.inputs?.[i.id] ?? i.def
      const res = { ...emptyResult(), hlines: def.script.hlines, ...def.calc(bars, inp) }
      const own = (c: Color) => (c === UP ? (env.up ?? c) : c === DOWN ? (env.down ?? c) : c)
      res.plots = res.plots.map((p) => (p.colors ? { ...p, colors: p.colors.map(own) } : p))
      while (res.plots.length < def.script.plots.length) res.plots.push({ values: [] })
      return res
    },
  }
}
