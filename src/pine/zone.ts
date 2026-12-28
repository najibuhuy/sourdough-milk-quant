// Pine Script engine, a TypeScript port of OpenBar's work/pine.
// MIT License, Copyright (c) 2026 margbug01. See LICENSE-OpenBar.

// Times in a time zone, in ms since the epoch.

export const dayMs = 86_400_000

const floorDiv = (a: number, b: number) => Math.floor(a / b)
const mod = (a: number, b: number) => ((a % b) + b) % b

export class Zone {
  readonly name: string
  private readonly fixed: number
  private readonly format: Intl.DateTimeFormat | null
  private readonly days = new Map<number, number>()
  private readonly quarters = new Map<number, number>()

  private constructor(name: string, fixed: number, format: Intl.DateTimeFormat | null) {
    this.name = name
    this.fixed = fixed
    this.format = format
  }

  static utc = new Zone('UTC', 0, null)

  static offset(name: string, ms: number): Zone {
    return new Zone(name, ms, null)
  }

  private static readonly loaded = new Map<string, Zone | null>()

  /** The zone of an IANA name, null for none. */
  static load(name: string): Zone | null {
    if (name === '' || name === 'UTC') return Zone.utc
    let z = Zone.loaded.get(name)
    if (z !== undefined) return z
    z = null
    if (name !== 'Local' && /^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+)*$/.test(name)) {
      try {
        const f = new Intl.DateTimeFormat('en-US', {
          timeZone: name,
          hourCycle: 'h23',
          year: 'numeric',
          month: 'numeric',
          day: 'numeric',
          hour: 'numeric',
          minute: 'numeric',
          second: 'numeric',
          era: 'short',
        })
        z = new Zone(name, 0, f)
      } catch {
        z = null
      }
    }
    Zone.loaded.set(name, z)
    return z
  }

  private read(t: number): number {
    const p: Record<string, string> = {}
    for (const part of this.format!.formatToParts(t)) p[part.type] = part.value
    const year = p.era === 'BC' ? 1 - Number(p.year) : Number(p.year)
    const local = utcMs(year, Number(p.month), Number(p.day), Number(p.hour) % 24, Number(p.minute), Number(p.second))
    return local - floorDiv(t, 1000) * 1000
  }

  /** How far local time is ahead of UTC at t. */
  off(t: number): number {
    if (this.format === null) return this.fixed
    if (!(t > -8.64e15 && t < 8.64e15)) return 0
    const day = floorDiv(t, dayMs)
    let o = this.days.get(day)
    if (o === undefined) {
      const a = this.read(day * dayMs)
      const b = this.read(Math.min((day + 1) * dayMs - 1000, 8.64e15))
      o = a === b ? a : NaN // NaN on a day the clocks change
      this.days.set(day, o)
    }
    if (o === o) return o
    const q = floorDiv(t, 900_000)
    let v = this.quarters.get(q)
    if (v === undefined) {
      v = this.read(q * 900_000)
      this.quarters.set(q, v)
    }
    return v
  }

  /** The time a local date and time is, each part running on past its end. */
  date(y: number, mo: number, d: number, h = 0, mi = 0, s = 0): number {
    const u = utcMs(y, mo, d, h, mi, s)
    const o = this.off(u)
    const o2 = this.off(u - o)
    return u - o2
  }
}

/** The days since 1970-01-01 of a date, mo from 1 and running on past 12. */
export function daysOf(y: number, mo: number, d: number): number {
  y += floorDiv(mo - 1, 12)
  mo = mod(mo - 1, 12) + 1
  const yy = mo <= 2 ? y - 1 : y
  const era = floorDiv(yy, 400)
  const yoe = yy - era * 400
  const doy = Math.floor((153 * (mo + (mo > 2 ? -3 : 9)) + 2) / 5) + d - 1
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy
  return era * 146097 + doe - 719468
}

export function utcMs(y: number, mo: number, d: number, h = 0, mi = 0, s = 0): number {
  return daysOf(y, mo, d) * dayMs + h * 3_600_000 + mi * 60_000 + s * 1000
}

/** A time's parts in a zone. */
export interface Parts {
  year: number
  /** 1 to 12 */
  month: number
  day: number
  /** 0 Sunday to 6 */
  weekday: number
  hour: number
  minute: number
  second: number
  ms: number
  /** from 1 */
  yearDay: number
  /** ms ahead of UTC */
  off: number
}

export function partsOf(t: number, zone: Zone): Parts {
  const off = zone.off(t)
  const local = t + off
  const days = floorDiv(local, dayMs)
  const rest = local - days * dayMs
  const z = days + 719468
  const era = floorDiv(z, 146097)
  const doe = z - era * 146097
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365)
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100))
  const mp = Math.floor((5 * doy + 2) / 153)
  const day = doy - Math.floor((153 * mp + 2) / 5) + 1
  const month = mp < 10 ? mp + 3 : mp - 9
  const year = yoe + era * 400 + (month <= 2 ? 1 : 0)
  return {
    year,
    month,
    day,
    weekday: mod(days + 4, 7),
    hour: Math.floor(rest / 3_600_000),
    minute: Math.floor(rest / 60_000) % 60,
    second: Math.floor(rest / 1000) % 60,
    ms: rest % 1000,
    yearDay: days - daysOf(year, 1, 1) + 1,
    off,
  }
}

export function isoWeek(p: Parts): number {
  const days = daysOf(p.year, p.month, p.day)
  const thursday = days - ((p.weekday + 6) % 7) + 3
  let y = p.year
  if (thursday < daysOf(y, 1, 1)) y--
  else if (thursday >= daysOf(y + 1, 1, 1)) y++
  return Math.floor((thursday - daysOf(y, 1, 1)) / 7) + 1
}

/** The start of the local date t is in. */
export function startOfDay(t: number, zone: Zone): number {
  const p = partsOf(t, zone)
  return zone.date(p.year, p.month, p.day)
}

export type TimePart = 'year' | 'month' | 'dayofmonth' | 'dayofweek' | 'hour' | 'minute' | 'second' | 'weekofyear'
export const timeParts: TimePart[] = ['year', 'month', 'dayofmonth', 'dayofweek', 'hour', 'minute', 'second', 'weekofyear']

export function timePart(t: number, zone: Zone, part: TimePart): number {
  const p = partsOf(t, zone)
  switch (part) {
    case 'year':
      return p.year
    case 'month':
      return p.month
    case 'dayofmonth':
      return p.day
    case 'dayofweek':
      return p.weekday + 1
    case 'hour':
      return p.hour
    case 'minute':
      return p.minute
    case 'second':
      return p.second
  }
  return isoWeek(p)
}

/** The zone of offset, a sign and H, HH, H:mm, HH:mm or HHmm. */
export function offsetZone(offset: string): Zone | null {
  const m = /^([+-])(?:(\d{1,2})(?::(\d{2}))?|(\d{2})(\d{2}))$/.exec(offset)
  if (!m) return null
  const h = Number(m[2] ?? m[4])
  const mi = Number(m[3] ?? m[5] ?? 0)
  if (h > 23 || mi > 59) return null
  if (h === 0 && mi === 0) return Zone.offset('GMT', 0)
  const ms = (h * 60 + mi) * 60_000
  const pad = (n: number) => String(n).padStart(2, '0')
  return Zone.offset(`GMT${m[1]}${pad(h)}:${pad(mi)}`, m[1] === '-' ? -ms : ms)
}

/** The zone of an IANA name or of UTC/GMT and an offset: H, HH, H:mm, HH:mm or
 *  HHmm after its sign. */
export function namedZone(zone: string): Zone | null {
  if (zone === 'UTC' || zone === 'GMT') return Zone.offset('GMT', 0)
  if (zone.startsWith('UTC') && zone.length > 3) return offsetZone(zone.slice(3))
  if (zone.startsWith('GMT') && (zone[3] === '+' || zone[3] === '-')) return offsetZone(zone.slice(3))
  return Zone.load(zone)
}

const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

/** Zones' short names by standard and summer time, for what Intl does not
 *  abbreviate in English. */
const shortNames: Record<string, [string, string]> = {
  'Europe/London': ['GMT', 'BST'],
  'Europe/Dublin': ['GMT', 'IST'],
  'Europe/Lisbon': ['WET', 'WEST'],
  'Europe/Moscow': ['MSK', 'MSK'],
  'Asia/Tokyo': ['JST', 'JST'],
  'Asia/Seoul': ['KST', 'KST'],
  'Asia/Shanghai': ['CST', 'CST'],
  'Asia/Taipei': ['CST', 'CST'],
  'Asia/Hong_Kong': ['HKT', 'HKT'],
  'Asia/Kolkata': ['IST', 'IST'],
  'Asia/Calcutta': ['IST', 'IST'],
  'Asia/Karachi': ['PKT', 'PKT'],
  'Asia/Manila': ['PST', 'PST'],
  'Asia/Jakarta': ['WIB', 'WIB'],
  'Asia/Pontianak': ['WIB', 'WIB'],
  'Asia/Makassar': ['WITA', 'WITA'],
  'Asia/Jayapura': ['WIT', 'WIT'],
  'Asia/Jerusalem': ['IST', 'IDT'],
  'Australia/Sydney': ['AEST', 'AEDT'],
  'Australia/Melbourne': ['AEST', 'AEDT'],
  'Australia/Brisbane': ['AEST', 'AEST'],
  'Australia/Adelaide': ['ACST', 'ACDT'],
  'Australia/Darwin': ['ACST', 'ACST'],
  'Australia/Perth': ['AWST', 'AWST'],
  'Pacific/Auckland': ['NZST', 'NZDT'],
  'Africa/Johannesburg': ['SAST', 'SAST'],
  'Africa/Lagos': ['WAT', 'WAT'],
  'Africa/Nairobi': ['EAT', 'EAT'],
}

function offsetText(off: number, colon: string): string {
  const m = Math.floor(Math.abs(off) / 60_000)
  const pad = (n: number) => String(n).padStart(2, '0')
  return (off < 0 ? '-' : '+') + pad(Math.floor(m / 60)) + colon + pad(m % 60)
}

/** A zone's short name at t, as EST, or GMT+03:00 for one without. */
function zoneName(t: number, zone: Zone, off: number): string {
  const y = partsOf(t, zone).year
  const std = Math.min(zone.off(utcMs(y, 1, 1)), zone.off(utcMs(y, 7, 1)))
  const summer = off > std
  if (zone.name === 'UTC') return 'UTC'
  if (Object.hasOwn(shortNames, zone.name)) return shortNames[zone.name][summer ? 1 : 0]
  if (/^GMT/.test(zone.name)) return zone.name
  if (zone.name.startsWith('Europe/')) {
    if (std === 3_600_000) return summer ? 'CEST' : 'CET'
    if (std === 7_200_000 && zone.off(utcMs(y, 7, 1)) !== std) return summer ? 'EEST' : 'EET'
  }
  if (zone.name.startsWith('America/') || zone.name.startsWith('US/') || zone.name.startsWith('Pacific/')) {
    const part = new Intl.DateTimeFormat('en-US', { timeZone: zone.name, timeZoneName: 'short' }).formatToParts(t).find((p) => p.type === 'timeZoneName')
    if (part && /^[A-Z]{3,4}$/.test(part.value)) return part.value
  }
  return 'GMT' + offsetText(off, ':')
}

/** t in zone written by a Java SimpleDateFormat pattern: a run of one letter
 *  is a field, text in quotes and what is no letter is as it is. fail stops
 *  the script, saying why. */
export function formatTimeText(t: number, zone: Zone, pattern: string, fail: (msg: string) => never): string {
  const at = partsOf(t, zone)
  let out = ''
  let quoted = false
  for (let i = 0; i < pattern.length; ) {
    const ch = pattern[i]
    if (ch === "'") {
      if (pattern[i + 1] === "'") {
        out += "'"
        i += 2
      } else {
        quoted = !quoted
        i++
      }
      continue
    }
    if (quoted || !/[a-zA-Z]/.test(ch)) {
      out += ch
      i++
      continue
    }
    let end = i + 1
    while (end < pattern.length && pattern[end] === ch) end++
    const width = end - i
    let n = -1
    switch (ch) {
      case 'y':
        n = at.year
        if (width === 2) n %= 100
        break
      case 'M':
        if (width < 3) n = at.month
        else out += width === 3 ? months[at.month - 1].slice(0, 3) : months[at.month - 1]
        break
      case 'd':
        n = at.day
        break
      case 'D':
        n = at.yearDay
        break
      case 'E':
        out += width < 4 ? weekdays[at.weekday].slice(0, 3) : weekdays[at.weekday]
        break
      case 'w': // the US week: from Sunday, the one of 1 January the first, in late December too
        n = 1
        if (at.month !== 12 || at.day + 6 - at.weekday <= 31) {
          const jan1 = mod(daysOf(at.year, 1, 1) + 4, 7)
          n = Math.floor((at.yearDay - 1 + jan1) / 7) + 1
        }
        break
      case 'W': {
        // weeks from Sunday, the one of the 1st the first
        const first = mod(daysOf(at.year, at.month, 1) + 4, 7)
        n = Math.floor((at.day - 1 + first) / 7) + 1
        break
      }
      case 'a':
        out += at.hour < 12 ? 'AM' : 'PM'
        break
      case 'h':
        n = ((at.hour + 11) % 12) + 1
        break
      case 'H':
        n = at.hour
        break
      case 'm':
        n = at.minute
        break
      case 's':
        n = at.second
        break
      case 'S':
        n = Math.floor(at.ms)
        break
      case 'Z':
        out += offsetText(at.off, '')
        break
      case 'z':
        if (width >= 4) fail(`str.format_time doesn't support full time zone names ("${pattern.slice(i, end)}"): use z or Z`)
        out += zoneName(t, zone, at.off)
        break
      default:
        fail(`str.format_time doesn't support the format letter "${pattern.slice(i, end)}"`)
    }
    if (n >= 0) out += String(n).padStart(width, '0')
    i = end
  }
  if (quoted) fail(`str.format_time's format "${pattern}" has an unmatched quote`)
  return out
}

const monthNames: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
}

/** timestamp's date string, ISO 8601's or RFC 2822's, null when it is not one.
 *  Its zone is Z, an offset on the time (15:30:00+02:00) or a word of its own
 *  (+0200, GMT+5, UTC); with none it is UTC, as TradingView has it. */
export function parseDate(s: string): number | null {
  s = s.trim()
  let zone: Zone = Zone.utc
  const sp = s.lastIndexOf(' ')
  if (s.endsWith('Z')) {
    s = s.slice(0, -1)
  } else {
    const word = sp > 0 ? s.slice(sp + 1) : ''
    const z = /^[+-]/.test(word) ? offsetZone(word) : /^(GMT|UTC)/.test(word) ? namedZone(word) : null
    if (z) {
      zone = z
      s = s.slice(0, sp)
    } else {
      const i = Math.max(s.lastIndexOf('+'), s.lastIndexOf('-'))
      if (i > 0 && s.slice(0, i).includes(':')) {
        const o = offsetZone(s.slice(i))
        if (o) {
          zone = o
          s = s.slice(0, i)
        }
      }
    }
  }
  const time = '(?:(\\d{1,2}):(\\d{2})(?::(\\d{2}))?)'
  let y = 0
  let mo = 0
  let d = 0
  let rest: (string | undefined)[] = []
  let m = new RegExp(`^(\\d{4})-(\\d{2})-(\\d{2})(?:[T ]${time})?$`).exec(s)
  if (m) {
    y = Number(m[1])
    mo = Number(m[2])
    d = Number(m[3])
    rest = m.slice(4)
  } else if ((m = new RegExp(`^(?:(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), )?(\\d{1,2}) ([A-Za-z]{3}) (\\d{4})(?: ${time})?$`).exec(s))) {
    d = Number(m[1])
    mo = monthNames[m[2].toLowerCase()] ?? 0
    y = Number(m[3])
    rest = m.slice(4)
  } else if ((m = new RegExp(`^([A-Za-z]{3}) (\\d{1,2}) (\\d{4})(?: ${time})?$`).exec(s))) {
    mo = monthNames[m[1].toLowerCase()] ?? 0
    d = Number(m[2])
    y = Number(m[3])
    rest = m.slice(4)
  } else {
    return null
  }
  const [h, mi, sec] = [0, 1, 2].map((i) => Number(rest[i] ?? 0))
  if (mo < 1 || mo > 12 || d < 1 || d > daysOf(y, mo + 1, 1) - daysOf(y, mo, 1) || h > 23 || mi > 59 || sec > 59) return null
  return zone.date(y, mo, d, h, mi, sec)
}

/** Whether t is in a session, as 0930-1600:23456, in zone. */
export function inSession(t: number, zone: Zone, spec: string): boolean {
  const at = partsOf(t, zone)
  const colon = spec.indexOf(':')
  const hours = colon < 0 ? spec : spec.slice(0, colon)
  const days = colon < 0 ? '' : spec.slice(colon + 1)
  if (days !== '' && !days.includes(String(at.weekday + 1))) return false
  const cur = at.hour * 100 + at.minute
  for (const part of hours.split(',')) {
    const m = /^(\d{4})-(\d{4})$/.exec(part.trim())
    if (!m) return true
    const s = Number(m[1])
    const e = Number(m[2])
    if ((s <= e && cur >= s && cur < e) || (s > e && (cur >= s || cur < e))) return true
  }
  return false
}
