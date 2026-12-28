/** Times in a named zone, without paying for Intl on every bar: a zone's
 *  offset only changes on the hour, so it is looked up once per hour. */

const zones = new Map<string, { fmt: Intl.DateTimeFormat; hours: Map<number, number> }>()

function zoneOf(tz: string) {
  let z = zones.get(tz)
  if (!z) {
    let fmt: Intl.DateTimeFormat
    const opts: Intl.DateTimeFormatOptions = {
      hourCycle: 'h23',
      year: 'numeric', month: 'numeric', day: 'numeric',
      hour: 'numeric', minute: 'numeric', second: 'numeric',
    }
    try {
      fmt = new Intl.DateTimeFormat('en-US', { ...opts, timeZone: tz })
    } catch {
      fmt = new Intl.DateTimeFormat('en-US', { ...opts, timeZone: 'UTC' })
    }
    z = { fmt, hours: new Map() }
    zones.set(tz, z)
  }
  return z
}

export function tzOffset(t: number, tz: string): number {
  if (tz === 'UTC') return 0
  const z = zoneOf(tz)
  const hour = Math.floor(t / 3_600_000)
  let off = z.hours.get(hour)
  if (off === undefined) {
    const at = hour * 3_600_000
    const p: Record<string, number> = {}
    for (const part of z.fmt.formatToParts(at)) {
      if (part.type !== 'literal') p[part.type] = Number(part.value)
    }
    off = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - at
    if (z.hours.size > 60_000) z.hours.clear()
    z.hours.set(hour, off)
  }
  return off
}

/** `t` moved so that the UTC getters of a Date read the zone's clock. */
export const localDate = (t: number, tz: string) => new Date(t + tzOffset(t, tz))

/** The instant the zone's clock shows this date and time. */
export function fromLocal(y: number, mo: number, d: number, h: number, mi: number, tz: string): number {
  const wall = Date.UTC(y, mo, d, h, mi)
  const first = wall - tzOffset(wall, tz)
  return wall - tzOffset(first, tz)
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const pad = (n: number) => String(n).padStart(2, '0')

export const monthName = (i: number) => MONTHS[i]

export function fmtClock(t: number, tz: string, secs = false): string {
  const d = localDate(t, tz)
  const base = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`
  return secs ? `${base}:${pad(d.getUTCSeconds())}` : base
}

export function fmtDate(t: number, tz: string): string {
  const d = localDate(t, tz)
  return `${DAYS[d.getUTCDay()]} ${pad(d.getUTCDate())} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`
}

export const fmtDateTime = (t: number, tz: string) => `${fmtDate(t, tz)}  ${fmtClock(t, tz)}`

/** ISO-like, for CSV files and inputs: 2026-12-28 14:30 */
export function fmtStamp(t: number, tz: string): string {
  const d = localDate(t, tz)
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`
}

export function fmtSpan(ms: number): string {
  const mins = Math.round(Math.abs(ms) / 60_000)
  const d = Math.floor(mins / 1440)
  const h = Math.floor((mins % 1440) / 60)
  const m = mins % 60
  const out: string[] = []
  if (d) out.push(`${d}d`)
  if (h) out.push(`${h}h`)
  if (m && d < 7) out.push(`${m}m`)
  return (ms < 0 ? '−' : '') + (out.join(' ') || '0m')
}

export const BROWSER_TZ = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'

export const TIMEZONES = [
  'UTC', 'Asia/Jakarta', 'Asia/Singapore', 'Asia/Shanghai', 'Asia/Hong_Kong', 'Asia/Tokyo',
  'Asia/Seoul', 'Asia/Kolkata', 'Asia/Dubai', 'Europe/London', 'Europe/Paris', 'Europe/Berlin',
  'Europe/Moscow', 'America/New_York', 'America/Chicago', 'America/Los_Angeles',
  'America/Sao_Paulo', 'Australia/Sydney',
]
