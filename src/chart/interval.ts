/** Chart intervals: '1m' '90m' '4h' '1d' '2d' '1w' '3M'. Lower-case m is
 *  minutes, upper-case M months, as TradingView writes them. */

export const INTERVALS = [
  '1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '12h', '1d', '1w', '1M',
]

const UNIT_MS: Record<string, number> = {
  s: 1000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
  w: 604_800_000,
  M: 2_629_800_000, // a twelfth of a year; only used to place future times
}

export function splitInterval(iv: string): { n: number; unit: string } {
  const m = /^(\d+)([smhdwM])$/.exec(iv)
  return m ? { n: Number(m[1]), unit: m[2] } : { n: 1, unit: 'd' }
}

export function intervalMs(iv: string): number {
  const { n, unit } = splitInterval(iv)
  return n * UNIT_MS[unit]
}

export const isIntraday = (iv: string) => 'smh'.includes(splitInterval(iv).unit)

/** What typing on the chart means: a number is minutes, `3h` `2D` `2W` `3M`
 *  say their unit. Null for what is no interval (0-led codes, over a day of
 *  minutes), which then opens the symbol search. */
export function parseInterval(text: string): string | null {
  const m = /^([1-9]\d{0,3})\s*([a-zA-Z]?)$/.exec(text.trim())
  if (!m) return null
  let n = Number(m[1])
  let unit = m[2]
  if (unit !== 'M' && unit !== 'm') unit = unit.toLowerCase()
  if (unit === '') unit = 'm'
  if (unit === 'm') {
    if (n > 1440) return null
    if (n === 1440) return '1d'
    if (n % 60 === 0) {
      n /= 60
      unit = 'h'
    }
  }
  if (unit === 'h' && n === 24) return '1d'
  const max: Record<string, number> = { s: 59, m: 1439, h: 24, d: 365, w: 52, M: 12 }
  if (!(unit in max) || n > max[unit]) return null
  return `${n}${unit}`
}

export function intervalLabel(iv: string): string {
  const { n, unit } = splitInterval(iv)
  return unit === 'd' || unit === 'w' ? `${n}${unit.toUpperCase()}` : `${n}${unit}`
}

export function intervalName(iv: string): string {
  const { n, unit } = splitInterval(iv)
  const names: Record<string, string> = {
    s: 'second', m: 'minute', h: 'hour', d: 'day', w: 'week', M: 'month',
  }
  return `${n} ${names[unit]}${n > 1 ? 's' : ''}`
}

/** Shortest first; months after everything else. */
export const compareIntervals = (a: string, b: string) => intervalMs(a) - intervalMs(b)
