import { isIntraday } from './interval'
import { localDate } from './time'

/** The hours a chart shows of markets that trade outside their regular ones:
 *  a CME future's regular hours only (`rth`), or a US stock's pre-market and
 *  after-hours too (`ext`). */

export type Hours = '' | 'rth' | 'ext'

/** What the settings ask for; the workspace keeps it. */
export const chosenHours = { rth: false, ext: false }

const FUTURE = /^CME:/
const STOCK = /^US:/

/** Whether a market has other hours to choose; an index does not trade. */
export const hasHours = (id: string, type = '') => FUTURE.test(id) || (STOCK.test(id) && type !== 'index')

/** What to ask of the server for these candles. */
export function hoursOf(id: string, interval: string): Hours {
  if (!isIntraday(interval)) return ''
  if (chosenHours.rth && FUTURE.test(id)) return 'rth'
  return chosenHours.ext && STOCK.test(id) ? 'ext' : ''
}

export type Part = 'pre' | 'post'
export const PARTS: Record<Part, { name: string; color: string }> = {
  pre: { name: 'Pre-market', color: '#fb8c00' },
  post: { name: 'After hours', color: '#2962ff' },
}

/** Which part of a US stock's day `t` is in; null in the regular hours. */
export function partOf(t: number): Part | null {
  const d = localDate(t, 'America/New_York')
  const min = d.getUTCHours() * 60 + d.getUTCMinutes()
  return min < 570 ? 'pre' : min >= 960 ? 'post' : null
}
