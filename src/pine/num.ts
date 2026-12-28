// Pine Script engine, a TypeScript port of OpenBar's work/pine.
// MIT License, Copyright (c) 2026 margbug01. See LICENSE-OpenBar.

// Numbers and their text, rounded and written as the original engine does.

export const nan = NaN

/** Rounds half away from zero. */
export function round(x: number): number {
  const t = Math.trunc(x)
  return Math.abs(x - t) >= 0.5 ? t + Math.sign(x) : t
}

/** Rounds half up, as math.round. */
export function roundHalfUp(v: number): number {
  return Math.floor(v + 0.5)
}

const minInt = -9223372036854775808

/** The whole part of x; na and what is past 64 bits is the least integer. */
export function toInt(x: number): number {
  if (x > -9.2e18 && x < 9.2e18) return Math.trunc(x) + 0
  return minInt
}

/** A window's length: 0 for na. */
export function length(v: number): number {
  return v !== v ? 0 : toInt(round(v))
}

export function truth(v: number): boolean {
  return v !== 0 && v === v
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(Math.max(v, lo), hi)
}

export function eqNa(a: number, b: number): boolean {
  return a === b || (a !== a && b !== b)
}

/** x's shortest digits without an exponent. */
export function plain(x: number): string {
  if (x !== x) return 'NaN'
  if (x === Infinity) return '+Inf'
  if (x === -Infinity) return '-Inf'
  if (x === 0) return Object.is(x, -0) ? '-0' : '0'
  const s = String(x)
  const e = s.indexOf('e')
  if (e < 0) return s
  let mant = s.slice(0, e)
  const exp = Number(s.slice(e + 1))
  const neg = mant[0] === '-'
  if (neg) mant = mant.slice(1)
  const dot = mant.indexOf('.')
  const digits = mant.replace('.', '')
  const at = (dot < 0 ? mant.length : dot) + exp
  let out: string
  if (at <= 0) out = '0.' + '0'.repeat(-at) + digits
  else if (at >= digits.length) out = digits + '0'.repeat(at - digits.length)
  else out = digits.slice(0, at) + '.' + digits.slice(at)
  return neg ? '-' + out : out
}

/** x with d decimals, a tie going to the even digit. */
export function fixed(x: number, d: number): string {
  if (x !== x) return 'NaN'
  if (x === Infinity) return '+Inf'
  if (x === -Infinity) return '-Inf'
  const neg = x < 0 || Object.is(x, -0)
  const a = Math.abs(x)
  let out: string
  const z = a * 2 ** (d + 1)
  if (a >= 1e21) {
    out = BigInt(a).toString() + (d > 0 ? '.' + '0'.repeat(d) : '')
  } else if (z % 2 === 1) {
    // Exactly half way between two of d decimals.
    let n = (BigInt(z) * 5n ** BigInt(d) - 1n) / 2n
    if (n % 2n === 1n) n += 1n
    const digits = n.toString().padStart(d + 1, '0')
    out = d > 0 ? digits.slice(0, digits.length - d) + '.' + digits.slice(digits.length - d) : digits
  } else {
    out = a.toFixed(d)
  }
  return neg ? '-' + out : out
}

/** x as messages write it. */
export function show(x: number): string {
  if (x !== x || x === 0 || !Number.isFinite(x)) return plain(x)
  const a = Math.abs(x)
  if (a >= 1e-4 && a < 1e21) return plain(x)
  const [m, e] = x.toExponential().split('e')
  const n = Math.abs(Number(e))
  return `${m}e${e[0] === '-' ? '-' : '+'}${n < 10 ? '0' : ''}${n}`
}

export function numText(v: number): string {
  if (v !== v) return 'NaN'
  return plain(round(v * 1e8) / 1e8)
}

// The number patterns str.format's {0,number,…} and str.tostring's format
// take, as Java's DecimalFormat: 0 a digit always shown, # one shown when
// there is one, . the decimal point, , the grouping, % times 100 and ‰ times
// 1000 with their sign, text in '…' as it is, and after a ; the prefix and
// suffix negative numbers take instead of a minus. Unlike Java, a number
// under 1 keeps its 0 before the point, as TradingView shows it.

/** The named styles of str.format's number placeholders. */
export const messageStyles: Record<string, string> = {
  '': '#,##0.###',
  integer: '#,##0',
  percent: '#,##0%',
  currency: '$#,##0.00',
}

/** v written by pattern, or pattern itself where it is no pattern. */
function patternText(v: number, pattern: string): string {
  return decimalText(v, pattern) ?? pattern
}

interface Subpattern {
  prefix: string
  body: string
  suffix: string
  multiplier: number
  /** what follows the first unquoted ; */
  negative: string | null
}

/** Reads p up to its first unquoted ;, null where it is no pattern. */
function parseSubpattern(p: string): Subpattern | null {
  const sp: Subpattern = { prefix: '', body: '', suffix: '', multiplier: 1, negative: null }
  let quoted = false
  let started = false
  let ended = false
  for (let i = 0; i < p.length; i++) {
    const ch = p[i]
    if (ch === "'") {
      if (p[i + 1] === "'") i++
      else {
        quoted = !quoted
        continue
      }
    } else if (!quoted) {
      if (ch === '#' || ch === '0' || ch === '.' || ch === ',') {
        if (ended) return null
        started = true
        sp.body += ch
        continue
      }
      if (ch === '%' || ch === '‰') {
        if (sp.multiplier !== 1) return null
        sp.multiplier = ch === '%' ? 100 : 1000
      } else if (ch === ';') {
        sp.negative = p.slice(i + 1)
        break
      }
    }
    if (started) {
      ended = true
      sp.suffix += ch
    } else {
      sp.prefix += ch
    }
  }
  return quoted ? null : sp
}

/** v written by pattern; null where pattern is not one the engine can write
 *  (an exponent, a misplaced 0 or #, two points). */
export function decimalText(v: number, pattern: string): string | null {
  const pos = parseSubpattern(pattern)
  if (pos === null || pos.body === '') return null
  let negPrefix = '-' + pos.prefix
  let negSuffix = pos.suffix
  if (pos.negative !== null) {
    const neg = parseSubpattern(pos.negative)
    if (neg === null || neg.negative !== null) return null
    negPrefix = neg.prefix
    negSuffix = neg.suffix
  }
  const dot = pos.body.indexOf('.')
  const decimal = dot >= 0
  let whole = decimal ? pos.body.slice(0, dot) : pos.body
  const fraction = decimal ? pos.body.slice(dot + 1) : ''
  if (/[.,]/.test(fraction) || whole.endsWith(',') || whole.includes(',,')) return null
  const comma = whole.lastIndexOf(',')
  const group = comma >= 0 ? whole.length - comma - 1 : 0
  whole = whole.replaceAll(',', '')
  if (whole === '' && fraction === '') return null
  const minInt = whole.split('0').length - 1
  const minFrac = fraction.split('0').length - 1
  if (whole.replace(/^#+/, '').includes('#') || fraction.replace(/^0+/, '').includes('0') || fraction.length > 100 || minInt > 100) return null
  v *= pos.multiplier
  if (!Number.isFinite(v)) return numText(v)
  const digits = fixed(Math.abs(v), fraction.length)
  const cut = digits.indexOf('.')
  let intPart = cut >= 0 ? digits.slice(0, cut) : digits
  let fracPart = cut >= 0 ? digits.slice(cut + 1) : ''
  while (fracPart.length > minFrac && fracPart.endsWith('0')) fracPart = fracPart.slice(0, -1)
  intPart = intPart.padStart(minInt, '0')
  if (group > 0) {
    let b = ''
    for (let i = 0; i < intPart.length; i++) {
      if (i > 0 && (intPart.length - i) % group === 0) b += ','
      b += intPart[i]
    }
    intPart = b
  }
  let text = intPart
  if (fracPart !== '' || (decimal && fraction === '')) text += '.' + fracPart
  // Rounded to nothing, it takes no minus.
  if (v < 0 && /[^0,]/.test(intPart + fracPart)) return negPrefix + text + negSuffix
  return pos.prefix + text + pos.suffix
}

/** str.tostring's v in format: a pattern, or one of the format.* kinds. */
export function formatNumber(v: number, format: string, tick: number): string {
  switch (format) {
    case '':
    case 'inherit':
    case 'price':
      return numText(v)
    case 'mintick':
      if (v !== v) return 'NaN'
      return fixed(round(v / tick) * tick, clamp(Math.ceil(-Math.log10(tick) - 1e-9), 0, 100))
    case 'percent': // not times 100: 85.68 is 85.68%
      return patternText(v, '0.00') + '%'
    case 'volume':
      for (const [size, unit] of volumeUnits) {
        if (Math.abs(v) >= size) return patternText(v / size, '0.###') + unit
      }
      return patternText(v, '0')
  }
  return patternText(v, format)
}

const volumeUnits: [number, string][] = [
  [1e9, 'B'],
  [1e6, 'M'],
  [1e3, 'K'],
]

// Colors, packed as RRGGBBAA in a number.

export function pack(r: number, g: number, b: number, a: number): number {
  return ((r << 24) | (g << 16) | (b << 8) | a) >>> 0
}

/** Whether v is a color, not na. */
export function isColor(v: number): boolean {
  return v >= 0 && v <= 0xffffffff
}

/** The alpha of transparency t, 0 opaque to 100 clear. */
export function alphaOf(t: number): number {
  return round(255 * (1 - clamp(t, 0, 100) / 100))
}

/** #RRGGBB or #RRGGBBAA as a packed color. */
export function parseColor(s: string): number {
  const v = parseInt(s.slice(1), 16)
  return s.length === 7 ? v * 256 + 255 : v
}

const css = new Map<number, string | null>()

/** A packed color as CSS, null for na and for one wholly clear. */
export function cssColor(v: number): string | null {
  let c = css.get(v)
  if (c !== undefined) return c
  c = null
  if (isColor(v)) {
    const u = Math.trunc(v) >>> 0
    const a = u & 255
    if (a === 255) c = '#' + (u >>> 8).toString(16).padStart(6, '0')
    else if (a > 0) c = `rgba(${u >>> 24},${(u >>> 16) & 255},${(u >>> 8) & 255},${Math.round((a / 255) * 1000) / 1000})`
  }
  if (css.size > 20_000) css.clear()
  css.set(v, c)
  return c
}

/** A CSS color as a packed one, null when it is not one the engine reads. */
export function fromCss(s: string): number | null {
  s = s.trim().toLowerCase()
  if (/^#([0-9a-f]{6}|[0-9a-f]{8})$/.test(s)) return parseColor(s)
  if (/^#[0-9a-f]{3,4}$/.test(s)) return parseColor('#' + [...s.slice(1)].map((c) => c + c).join(''))
  const m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/.exec(s)
  if (!m) return s === 'transparent' ? 0 : null
  const a = m[4] === undefined ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4])
  const ch = (v: string) => clamp(round(parseFloat(v)), 0, 255)
  return pack(ch(m[1]), ch(m[2]), ch(m[3]), clamp(round(a * 255), 0, 255))
}

/** What a condition reads as. */
export const boolText = (v: number) => (v !== v ? 'NaN' : v !== 0 ? 'true' : 'false')
