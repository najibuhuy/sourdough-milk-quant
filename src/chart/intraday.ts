import { fetchBars } from './feed'
import { intervalMs } from './interval'
import type { Bar } from './types'

/** The minutes inside candles of a day: one day, or a few in a row. */

const DAY = 86_400_000
export const MOST_DAYS = 10

/** Minutes a market trades in a day, from its session ("0930-1600"). */
export function sessionMs(session: string): number {
  const m = /^(\d\d)(\d\d)-(\d\d)(\d\d)$/.exec(session)
  if (!m) return DAY
  const [h0, m0, h1, m1] = m.slice(1).map(Number)
  const mins = h1 * 60 + m1 - h0 * 60 - m0
  return (mins > 0 ? mins : mins + 1440) * 60_000
}

export interface DayBars {
  interval: string
  bars: Bar[]
}

/** A day in the finest candles its source still has: few keep minutes long. */
export async function dayBars(id: string, from: number, next: number | null): Promise<DayBars> {
  const to = Math.min(next ?? Infinity, from + DAY)
  let trouble: unknown = null
  for (const interval of ['1m', '5m', '15m', '1h']) {
    try {
      const page = await fetchBars(id, interval, to, Math.ceil((to - from) / intervalMs(interval)))
      const bars = page.bars.filter((b) => b.t >= from && b.t < to)
      if (bars.length > 1) return { interval, bars }
    } catch (e) {
      trouble = e
    }
  }
  if (trouble) throw trouble
  return { interval: '', bars: [] }
}

export interface DayPoint {
  bar: Bar
  /** place across all the days shown, 0 to 1 */
  x: number
  day: number
  /** the day's average price so far, by volume; NaN without volume */
  avg: number
}

/** Days side by side, each as wide as a full session, so that a day still
 *  trading leaves its rest empty. */
export function placeDays(days: { t: number; got: DayBars | undefined }[], session: string): DayPoint[] {
  const all = session === '24x7'
  const full = sessionMs(session)
  return days.flatMap(({ t, got }, day) => {
    if (!got || got.bars.length === 0) return []
    const step = intervalMs(got.interval)
    const start = all ? t : got.bars[0].t
    const len = Math.max(full, got.bars[got.bars.length - 1].t + step - start)
    let pv = 0
    let vol = 0
    return got.bars.map((bar) => {
      pv += ((bar.h + bar.l + bar.c) / 3) * bar.v
      vol += bar.v
      return { bar, day, x: (day + (bar.t + step - start) / len) / days.length, avg: vol > 0 ? pv / vol : NaN }
    })
  })
}
