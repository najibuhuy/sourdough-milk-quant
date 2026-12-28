// Spot against perpetual and the big trades follow OpenBar's spotperp.go and
// flow.go (MIT, (c) 2026 margbug01), themselves ported from
// https://github.com/zadescoxp/order-flow-screener (Apache-2.0, commit
// d65197f). Rewritten and changed.
import type { Color, PlotSeries } from '../pine/types'
import type { Channel, Recorder } from './live'
import type { MicroEvent } from './micro'
import type { Special } from './native'
import { lowerBound } from './transforms'
import type { Bar } from './types'
import { fmtShort } from './util'

/** What the recorded order flow comes to on each bar. */

export const LIVE: Partial<Record<Special, { own: Channel[]; pair?: Channel[] }>> = {
  bigtrades: { own: ['trades'] },
  micro: { own: ['trades', 'depth'] },
  obi: { own: ['book'] },
  heatmap: { own: ['book'] },
  spcvd: { own: ['trades'], pair: ['trades'] },
  liq: { own: ['liqs'] },
}

const blank = (n: number) => new Array<number>(n).fill(NaN)
const endOf = (bars: Bar[], i: number, step: number) => (i + 1 < bars.length ? bars[i + 1].t : bars[i].t + step)
/** The bar a time falls in, -1 for none. */
export const barAt = (bars: Bar[], t: number, step: number) => {
  const i = lowerBound(bars, t + 1) - 1
  return i >= 0 && t < endOf(bars, i, step) ? i : -1
}

/** Each bar's last reading of the book's imbalance. */
export function obiPlot(rec: Recorder, bars: Bar[], step: number, up: Color, down: Color): PlotSeries[] {
  const values = blank(bars.length)
  for (const [t, v] of rec.obi) {
    const i = barAt(bars, t, step)
    if (i >= 0) values[i] = v
  }
  return [{ values, colors: values.map((v) => (v >= 0 ? up : down)) }]
}

/** Both markets' bought less sold, added up from the first second recorded. */
export function spotPerpPlots(spot: Recorder, perp: Recorder, bars: Bar[], step: number): PlotSeries[] {
  const from = Math.max(spot.since.trades ?? Infinity, perp.since.trades ?? Infinity)
  return [spot, perp].map((r) => {
    const values = blank(bars.length)
    let sum = 0
    for (const s of r.secs) {
      if (s.t < from) continue
      sum += s.net
      const i = barAt(bars, s.t, step)
      if (i >= 0) values[i] = sum
    }
    // a bar without a trade stands where the one before did
    for (let i = 1; i < values.length; i++) if (Number.isNaN(values[i]) && bars[i].t > from) values[i] = values[i - 1]
    return { values }
  })
}

const LEAD = 1.5
const NOISE = 0.1

/** Who led the last five minutes, and whether the two agree. */
export function spotPerpText(spot: Recorder, perp: Recorder): string {
  const end = Math.max(spot.secs[spot.secs.length - 1]?.t ?? 0, perp.secs[perp.secs.length - 1]?.t ?? 0)
  const net = (r: Recorder) => {
    let sum = 0
    for (let i = r.secs.length - 1; i >= 0 && r.secs[i].t > end - 300_000; i--) sum += r.secs[i].net
    return sum
  }
  const [s, p] = [net(spot), net(perp)]
  const [a, b] = [Math.abs(s), Math.abs(p)]
  if (a === 0 && b === 0) return 'waiting for trades'
  const lead = a >= b * LEAD ? 'spot leads' : b >= a * LEAD ? 'perpetual leads' : 'even'
  const floor = Math.max(a, b) * NOISE
  return `5 min: ${lead}${a > floor && b > floor && s > 0 !== p > 0 ? ', opposite ways' : ''}`
}

/** Liquidated in each bar: shorts above zero, longs below. */
export function liqPlots(rec: Recorder, bars: Bar[], step: number): PlotSeries[] {
  const [shorts, longs] = [blank(bars.length), blank(bars.length)]
  const since = rec.since.liqs ?? Infinity
  for (let i = bars.length - 1; i >= 0 && endOf(bars, i, step) > since; i--) shorts[i] = longs[i] = 0
  for (const [t, price, qty, side] of rec.liqs) {
    const i = barAt(bars, t, step)
    if (i < 0) continue
    if (side > 0) longs[i] = (longs[i] || 0) - price * qty
    else shorts[i] = (shorts[i] || 0) + price * qty
  }
  return [{ values: shorts }, { values: longs }]
}

export interface Bubble {
  bar: number
  price: number
  worth: number
  side: 1 | -1
  text: string
}

/** Each bar's largest trade of a side that is `ratio` average trades. */
export function bigTrades(rec: Recorder, bars: Bar[], step: number, ratio: number): Bubble[] {
  const best = new Map<string, Bubble & { qty: number }>()
  for (const b of rec.bigs) {
    if (b.ratio < ratio) continue
    const bar = barAt(bars, b.t, step)
    const key = `${bar}|${b.side}`
    if (bar < 0 || (best.get(key)?.qty ?? 0) >= b.qty) continue
    const worth = b.price * b.qty
    best.set(key, {
      bar, price: b.price, qty: b.qty, worth, side: b.side,
      text: `${b.side > 0 ? 'Bought' : 'Sold'} ${fmtShort(b.qty)} at ${b.price}, ${fmtShort(worth)} in all: ${b.ratio.toFixed(1)} average trades`,
    })
  }
  return [...best.values()]
}

/** Liquidations worth at least `floor`. */
export const bigLiqs = (rec: Recorder, bars: Bar[], step: number, floor: number): Bubble[] =>
  rec.liqs.filter((l) => l[1] * l[2] >= floor).flatMap(([t, price, qty, side]) => {
    const bar = barAt(bars, t, step)
    return bar < 0 ? [] : [{
      bar, price, worth: price * qty, side: -side as 1 | -1,
      text: `${side > 0 ? 'Long' : 'Short'} liquidated: ${fmtShort(price * qty)} at ${price}`,
    }]
  })

export const microText = (e: MicroEvent) =>
  e.kind === 'iceberg'
    ? `Iceberg ${e.bid ? 'bid' : 'offer'} at ${e.price}: ${fmtShort(e.volume)} traded, ${e.ratio.toFixed(1)}× the ${fmtShort(e.shown)} shown, and it keeps refilling`
    : `Absorption at ${Number(e.price.toPrecision(10))}: ${fmtShort(e.volume)} ${e.bid ? 'sold into it' : 'bought from it'} in 10 s (${e.ratio.toFixed(1)}× the usual) and the price held`
