// Pine Script engine, a TypeScript port of OpenBar's work/pine.
// MIT License, Copyright (c) 2026 margbug01. See LICENSE-OpenBar.

// The built-in functions that are not the ta.* ones, a declaration or a
// drawing: math.*, str.*, color.*, the times and the log.

import type { Compiler } from './compile'
import {
  given, isNaX, kFloat, konstX, kStr, maxLogs, maxTextLength, numX, strX, textX, voidX, arrRef,
  type Cx, type LogEntry, type Machine, type NumFn, type StrFn,
} from './core'
import { bad, quote, RunError } from './err'
import {
  alphaOf, boolText, clamp, decimalText, formatNumber, isColor, length, messageStyles, nan, numText, pack, round, roundHalfUp, show, toInt, truth,
} from './num'
import { matcher, type Matcher } from './regex'
import { builtinFuncs, fn, need, needText, or, type Bfn } from './registry'
import { heikinPrefix, parseTF, periodOf, stripHeikin, tfFromSeconds, tfMillis, type TF } from './security'
import { enumTitle } from './udt'
import { formatTimeText, inSession, namedZone, parseDate, partsOf, timePart, timeParts, type Zone } from './zone'
import './decl'
import './strategy'
import './ta'

const flag = (b: boolean) => (b ? 1 : 0)

// ---------------------------------------------------------------- numbers

/** A function of numbers alone, folded to a constant when they are. */
function pure(params: string[], names: string[], f: (a: NumFn[]) => NumFn): Bfn {
  return { ...fn(params, names, (_, a) => numX(f(a.map((v) => v.f)))), pure: true }
}

/** pure for a function whose number is a packed color. */
function colorFn(params: string[], names: string[], f: (a: NumFn[]) => NumFn): Bfn {
  const b = pure(params, names, f)
  return {
    ...b,
    compile(c, a, x) {
      const v = b.compile(c, a, x)
      v.lit = 'color'
      return v
    },
  }
}

function math1(f: (v: number) => number): Bfn {
  return pure(['number'], ['number'], ([a]) => (m) => f(a(m)))
}

/** Folds the numbers given, as math.max does: na when one is. */
function fold(f: (a: number, b: number) => number, avg: boolean): Bfn {
  return {
    params: ['number0', 'number1', 'number…'],
    pure: true,
    compile(_, a, x) {
      const xs = a.filter(given)
      for (const v of xs) if (v.k !== kFloat) bad(v.tok, `${x.fn}'s arguments must be numbers`)
      if (xs.length < 2) bad(x.t, `${x.fn} needs at least two numbers`)
      const fs = xs.map((v) => v.f)
      if (fs.length === 2 && !avg) {
        const [p, q] = fs
        return numX((m) => f(p(m), q(m)))
      }
      return numX((m) => {
        let r = fs[0](m)
        for (let i = 1; i < fs.length; i++) r = f(r, fs[i](m))
        return avg ? r / fs.length : r
      })
    },
  }
}

/** As IEEE 754 has it, which JavaScript's differs from: 1 to any power is 1,
 *  and -1 to an endless one. */
function pow(b: number, e: number): number {
  if (b === 1 || (b === -1 && (e === Infinity || e === -Infinity))) return 1
  return Math.pow(b, e)
}

const f1 = (name: string) => pure([name], [name], ([a]) => a)

Object.assign(builtinFuncs, {
  na: pure(['x'], ['x'], ([a]) => (m) => {
    const v = a(m)
    return v !== v ? 1 : 0
  }),
  nz: fn(['source', 'replacement'], ['source'], (_, [a, b]) => {
    const src = a.f
    const rep = or(b, 0).f
    return numX((m) => {
      const v = src(m)
      return v === v ? v : rep(m)
    })
  }),
  iff: pure(['condition', 'then', '_else'], ['condition', 'then', '_else'], ([c, a, b]) => (m) => (truth(c(m)) ? a(m) : b(m))),
  int: math1OfX(Math.trunc),
  float: f1('x'),
  color: f1('x'),
  bool: math1OfX((v) => flag(truth(v))),
  fixnan: fn(['source'], ['source'], (c, [a]) => {
    const o = c.previousSlot()
    const { f } = a
    return numX((m) => {
      let v = f(m)
      if (v !== v && m.i > 0) v = m.history(o, 1)
      m.regs[o] = v
      return v
    })
  }),

  'math.abs': math1(Math.abs),
  'math.acos': math1(Math.acos),
  'math.asin': math1(Math.asin),
  'math.atan': math1(Math.atan),
  'math.ceil': math1(Math.ceil),
  'math.cos': math1(Math.cos),
  'math.exp': math1(Math.exp),
  'math.floor': math1(Math.floor),
  'math.log': math1(Math.log),
  'math.log10': math1(Math.log10),
  'math.sin': math1(Math.sin),
  'math.sqrt': math1(Math.sqrt),
  'math.tan': math1(Math.tan),
  'math.todegrees': math1((v) => (v * 180) / Math.PI),
  'math.toradians': math1((v) => (v * Math.PI) / 180),
  'math.sign': math1(Math.sign),
  'math.pow': pure(['base', 'exponent'], ['base', 'exponent'], ([b, e]) => (m) => pow(b(m), e(m))),
  'math.round': {
    params: ['number', 'precision'],
    pure: true,
    compile(_, a, x) {
      need(x, a, ['number', 'precision'], given(a[1]) ? ['number', 'precision'] : ['number'])
      const v = a[0].f
      if (!given(a[1])) return numX((m) => roundHalfUp(v(m)))
      const d = a[1].f
      return numX((m) => {
        const p = Math.pow(10, round(d(m)))
        return roundHalfUp(v(m) * p) / p
      })
    },
  },
  'math.round_to_mintick': fn(['number'], ['number'], (_, [a]) => {
    const { f } = a
    return numX((m) => {
      const t = m.tick()
      return roundHalfUp(f(m) / t) * t
    })
  }),
  'math.max': fold(Math.max, false),
  'math.min': fold(Math.min, false),
  'math.avg': fold((a, b) => a + b, true),
} satisfies Record<string, Bfn>)

// nz(x) of constants folds as the others do.
builtinFuncs.nz.pure = true

function math1OfX(f: (v: number) => number): Bfn {
  return pure(['x'], ['x'], ([a]) => (m) => f(a(m)))
}

// ---------------------------------------------------------------- texts

// Positions count characters, from 0, and a text that is na is ''.

/** Pine's limit on what str.repeat gives. */
const maxText = 40_960

/** The characters of s, null when each is one of its units. */
function characters(s: string): string[] | null {
  return /[\ud800-\udfff]/.test(s) ? [...s] : null
}

const textLength = (s: string) => characters(s)?.length ?? s.length

/** A number, or a truth, about a text and another looked for in it. */
function textPairFn(f: (s: string, sub: string) => number): Bfn {
  const params = ['source', 'str']
  return {
    params,
    pure: true,
    compile(_, a, x) {
      needText(x, a, params, params)
      const [s, sub] = [a[0].s, a[1].s]
      return numX((m) => f(s(m), sub(m)))
    },
  }
}

function strFn(f: (s: string) => string): Bfn {
  return {
    params: ['source'],
    pure: true,
    compile(_, a, x) {
      needText(x, a, ['source'], ['source'])
      const { s } = a[0]
      return textX((m) => f(s(m)))
    },
  }
}

/** Changes the case of a text by the character: one whose other case is more
 *  than a character stays. */
function cased(s: string, f: (s: string) => string): string {
  const all = f(s)
  if (/^[\0-\x7f]*$/.test(s)) return all
  let out = ''
  for (const ch of s) {
    const u = f(ch)
    out += [...u].length === 1 ? u : ch
  }
  return out
}

/** s from the character at begin (na, the first) up to the one at end, or to
 *  its last when end is na or past it. */
function substring(m: Machine, s: string, begin: number, end: number): string {
  const r = characters(s)
  const n = r?.length ?? s.length
  const from = length(begin)
  if (from < 0 || from > n) m.fail(`str.substring's start ${from} is past the text's length ${n}`)
  const to = end < n ? length(end) : n
  if (to < from) m.fail(`str.substring's end ${to} is before its start ${from}`)
  return r === null ? s.slice(from, to) : r.slice(from, to).join('')
}

/** s with target's nth occurrence, from 0, replaced; s itself when it has no
 *  such one. An empty target is between any two characters, and at both ends. */
function replaceNth(s: string, target: string, replacement: string, n: number): string {
  if (n < 0) return s
  for (let at = 0; ; n--) {
    at = s.indexOf(target, at)
    if (at < 0) return s
    if (n === 0) return s.slice(0, at) + replacement + s.slice(at + target.length)
    let step = target.length
    if (step === 0) {
      if (at === s.length) return s
      step = s.codePointAt(at)! > 0xffff ? 2 : 1
    }
    at += step
  }
}

function replaceAll(m: Machine, s: string, target: string, replacement: string): string {
  const parts = target === '' ? [...s] : s.split(target)
  // The size is known before the text is built.
  const cuts = target === '' ? parts.length + 1 : parts.length - 1
  if (s.length + cuts * (replacement.length - target.length) > maxTextLength) m.fail(`A text is longer than ${maxTextLength} characters`)
  m.budget.spend(s.length >> 3)
  if (target === '') return replacement + parts.map((p) => p + replacement).join('')
  return parts.join(replacement)
}

function repeat(m: Machine, s: string, n: number, separator: string): string {
  if (n < 0) m.fail(`str.repeat's count ${n} cannot be negative`)
  if (n === 0) return ''
  const size = textLength(s + separator)
  if (size > 0 && n > Math.trunc((maxText + textLength(separator)) / size)) m.fail(`str.repeat's result is longer than ${maxText} characters`)
  if (size === 0) return ''
  return (s + separator).repeat(n - 1) + s
}

/** The number s writes in digits, with a sign and a point at most, na for
 *  anything else: '1,234' and '1e5' too, as in TradingView. */
function textNumber(s: string): number {
  if (!/^[+-]?([0-9]+\.?[0-9]*|\.[0-9]+)$/.test(s)) return nan
  const v = parseFloat(s)
  return Number.isFinite(v) ? v : nan
}

/** format with {0}, {1}… put in for args, as Java's MessageFormat: a quote
 *  starts or ends quoted text, two are one quote, {i} and
 *  {i,number[,pattern]} write a number by a DecimalFormat pattern (#,##0.###
 *  by default). A {i,date…}, {i,time…} or {i,choice…} writes a number as
 *  str.tostring does, and a placeholder of no argument stays as it is. */
function formatText(m: Machine, format: string, args: Cx[]): string {
  const values = args.map((v) => (v.k === kStr ? v.s(m) : v.k === kFloat ? v.f(m) : nan))
  let out = ''
  let quoted = false
  for (let i = 0; i < format.length; ) {
    const ch = format[i]
    if (ch === "'") {
      if (format[i + 1] === "'") {
        out += "'"
        i += 2
      } else {
        quoted = !quoted
        i++
      }
      continue
    }
    if (quoted || ch !== '{') {
      out += ch
      i++
      continue
    }
    let end = format.indexOf('}', i + 1)
    if (end < 0) return out + format.slice(i)
    let parts = placeholder(format.slice(i + 1, end))
    if (parts.length === 1 || parts[1].trim() === 'number') {
      let inner = false
      for (end = i + 1; end < format.length; end++) {
        if (format[end] === "'") {
          if (format[end + 1] === "'") end++
          else inner = !inner
        } else if (!inner && format[end] === '}') {
          break
        }
      }
      if (end >= format.length) return out + format.slice(i)
      parts = placeholder(format.slice(i + 1, end))
    }
    const whole = format.slice(i, end + 1)
    i = end + 1
    const which = parts[0].trim()
    const j = /^\+?\d{1,9}$/.test(which) ? Number(which) : -1
    if (j < 0 || j >= args.length || !given(args[j])) {
      out += whole
      continue
    }
    const numeric = parts.length > 1 && parts[1].trim() === 'number'
    const v = values[j]
    if (typeof v === 'string') {
      if (numeric) m.fail(`str.format's {${j},number} needs a number, but was given text`)
      out += v
    } else if (args[j].bool && !numeric) {
      out += boolText(v)
    } else if (parts.length > 1 && !numeric) {
      out += numText(v)
    } else {
      let pattern = messageStyles['']
      if (parts.length === 3) pattern = parts[2].trim()
      if (pattern !== '' && Object.hasOwn(messageStyles, pattern)) pattern = messageStyles[pattern]
      out += decimalText(v, pattern) ?? m.fail(`str.format cannot write the number format ${quote(pattern)}`)
    }
  }
  return m.fit(out)
}

/** A placeholder's three parts at most, by its first two commas. */
function placeholder(s: string): string[] {
  const p = s.indexOf(',')
  if (p < 0) return [s]
  const q = s.indexOf(',', p + 1)
  return q < 0 ? [s.slice(0, p), s.slice(p + 1)] : [s.slice(0, p), s.slice(p + 1, q), s.slice(q + 1)]
}

const text = (f: StrFn) => textX(f)

Object.assign(builtinFuncs, {
  'str.tostring': {
    params: ['value', 'format'],
    pure: true,
    compile(c, a, x) {
      const [v, form] = a
      if (v.k === kStr) return v
      need(x, a, ['value', 'format'], ['value'])
      if (v.ref.arr && v.ref.coll === '' && ['', 'float', 'int', 'bool', 'string'].includes(v.ref.elem)) {
        // [1, 2.5, NaN]
        const { elem } = v.ref
        const pattern = !given(form) || isNaX(form) ? null : form.k === kStr ? form.s : bad(form.tok, `${x.fn}'s argument format must be text`)
        const each = (m: Machine, e: number) =>
          elem === 'string' ? m.text(e) : elem === 'bool' ? boolText(e) : pattern === null ? numText(e) : formatNumber(e, pattern(m), m.tick())
        return text((m) => m.fit('[' + m.array(v.f(m)).map((e) => each(m, e)).join(', ') + ']'))
      }
      const e = c.enums.get(v.ref.obj)
      if (e) return text((m) => enumTitle(e, v.f(m))) // its field's title
      if (v.ref.arr || v.ref.obj !== '') bad(v.tok, `${x.fn} takes a number, a bool or text`)
      const { f } = v
      if (v.bool) return text((m) => boolText(f(m)))
      if (!given(form) || isNaX(form)) return text((m) => numText(f(m)))
      if (form.k !== kStr) bad(form.tok, `${x.fn}'s argument format must be text`)
      const format = form.s
      return text((m) => formatNumber(f(m), format(m), m.tick()))
    },
  },
  'str.format': {
    params: ['formatString', 'arg…'],
    compile(_, a, x) {
      if (!given(a[0]) || a[0].k !== kStr) bad(x.t, "str.format's first argument must be text")
      const format = a[0].s
      const args = formatArgs(a, x.fn)
      return text((m) => formatText(m, format(m), args))
    },
  },
  'str.format_time': {
    params: ['time', 'format', 'timezone'],
    compile(_, a, x) {
      const params = ['time', 'format', 'timezone']
      need(x, a, params, ['time'])
      for (const i of [1, 2]) if (given(a[i]) && a[i].k !== kStr) bad(a[i].tok, `${x.fn}'s argument ${params[i]} must be text`)
      const at = a[0].f
      const form = given(a[1]) ? a[1].s : () => "yyyy-MM-dd'T'HH:mm:ssZ"
      const zoneOf = zoneArg(a[2], x.fn)
      return text((m) => {
        let v = at(m)
        const pattern = form(m)
        const zone = zoneOf(m)
        if (v !== v) v = 0 // na is the epoch, as on TradingView
        if (Math.abs(v) > 8.64e15) m.fail(`str.format_time's time ${show(v)} is out of the range that can be written`)
        return m.fit(formatTimeText(Math.trunc(v), zone, pattern, (msg) => m.fail(msg)))
      })
    },
  },
  'str.split': {
    params: ['string', 'separator'],
    compile(c, a, x) {
      needText(x, a, ['string', 'separator'], ['string', 'separator'])
      c.s.arrays = true
      const [s, sep] = [a[0].s, a[1].s]
      const out = numX((m) => {
        const by = sep(m)
        const v = s(m)
        const parts = by === '' ? [...v] : v.split(by)
        return m.newArray(parts.map((p) => m.intern(p)), false)
      })
      out.ref = arrRef('string')
      return out
    },
  },
  'str.length': {
    params: ['string'],
    pure: true,
    compile(_, a, x) {
      needText(x, a, ['string'], ['string'])
      const { s } = a[0]
      return numX((m) => textLength(s(m)))
    },
  },
  'str.contains': textPairFn((s, sub) => flag(s.includes(sub))),
  'str.startswith': textPairFn((s, sub) => flag(s.startsWith(sub))),
  'str.endswith': textPairFn((s, sub) => flag(s.endsWith(sub))),
  'str.pos': textPairFn((s, sub) => {
    const i = s.indexOf(sub)
    return i < 0 ? nan : textLength(s.slice(0, i))
  }),
  'str.upper': strFn((s) => cased(s, (v) => v.toUpperCase())),
  'str.lower': strFn((s) => cased(s, (v) => v.toLowerCase())),
  'str.trim': strFn((s) => s.replace(/^[ \t\n\v\f\r]+/, '').replace(/[ \t\n\v\f\r]+$/, '')),
  'str.tonumber': {
    params: ['string'],
    pure: true,
    compile(_, a, x) {
      needText(x, a, ['string'], ['string'])
      const { s } = a[0]
      return numX((m) => textNumber(s(m)))
    },
  },
  'str.substring': {
    params: ['source', 'begin_pos', 'end_pos'],
    pure: true,
    compile(_, a, x) {
      const params = ['source', 'begin_pos', 'end_pos']
      a[2] = or(a[2], nan)
      needText(x, a, params, ['source'])
      need(x, a, params, ['begin_pos', 'end_pos'])
      const { s } = a[0]
      const [, begin, end] = a.map((v) => v.f)
      return text((m) => substring(m, s(m), begin(m), end(m)))
    },
  },
  'str.replace': {
    params: ['source', 'target', 'replacement', 'occurrence'],
    pure: true,
    compile(_, a, x) {
      const params = ['source', 'target', 'replacement', 'occurrence']
      a[3] = or(a[3], 0)
      needText(x, a, params, params.slice(0, 3))
      need(x, a, params, ['occurrence'])
      const [s, target, by] = a.map((v) => v.s)
      const n = a[3].f
      return text((m) => m.fit(replaceNth(s(m), target(m), by(m), length(n(m)))))
    },
  },
  'str.replace_all': {
    params: ['source', 'target', 'replacement'],
    pure: true,
    compile(_, a, x) {
      const params = ['source', 'target', 'replacement']
      needText(x, a, params, params)
      const [s, target, by] = a.map((v) => v.s)
      return text((m) => replaceAll(m, s(m), target(m), by(m)))
    },
  },
  'str.repeat': {
    params: ['source', 'repeat', 'separator'],
    pure: true,
    compile(_, a, x) {
      const params = ['source', 'repeat', 'separator']
      if (!given(a[2])) a[2] = strX('')
      needText(x, a, params, ['source', 'separator'])
      need(x, a, params, ['repeat'])
      const [s, n, by] = [a[0].s, a[1].f, a[2].s]
      return text((m) => repeat(m, s(m), length(n(m)), by(m)))
    },
  },
  // The first part of the text its regular expression matches, '' for none. It
  // takes what RE2 does: one with lookaround, backreferences or possessive
  // quantifiers stops the script, saying so.
  'str.match': {
    params: ['source', 'regex'],
    pure: true,
    compile(_, a, x) {
      needText(x, a, ['source', 'regex'], ['source', 'regex'])
      const [s, regex] = [a[0].s, a[1].s]
      let last: Matcher | null = null // it seldom changes from bar to bar
      let of = ''
      return text((m) => {
        const pattern = regex(m)
        if (last === null || of !== pattern) {
          of = pattern
          last =
            matcher(pattern) ??
            m.fail(`str.match cannot use the regular expression ${quote(pattern)} (lookaround, backreferences and possessive quantifiers are not supported)`)
        }
        return last(s(m), (n) => m.budget.spend(n))
      })
    },
  },
} satisfies Record<string, Bfn>)

/** The values a format takes: numbers and texts, those that say nothing as
 *  text left out. */
function formatArgs(a: Cx[], name: string): Cx[] {
  const args = a.slice(1)
  for (const v of args) {
    if (given(v) && ((v.k !== kFloat && v.k !== kStr) || v.ref.arr)) bad(v.tok, `${name} takes numbers and texts`)
  }
  return args
}

// ---------------------------------------------------------------- colors

const channel = (v: number) => clamp(round(v), 0, 255)

function channelFn(k: number): Bfn {
  return pure(['color'], ['color'], ([a]) => (m) => {
    const v = a(m)
    if (!isColor(v)) return nan
    const byte = (Math.trunc(v) >>> (24 - 8 * k)) & 255
    return k < 3 ? byte : round((1 - byte / 255) * 100) + 0
  })
}

const gradientParams = ['value', 'bottom_value', 'top_value', 'bottom_color', 'top_color']

Object.assign(builtinFuncs, {
  'color.new': {
    params: ['color', 'transp'],
    pure: true,
    compile(_, a, x) {
      need(x, a, ['color', 'transp'], given(a[1]) ? ['color', 'transp'] : ['color'])
      const col = a[0].f
      const tr = or(a[1], 0).f
      const v = numX((m) => {
        const c = col(m)
        const t = tr(m)
        return !isColor(c) || t !== t ? nan : Math.floor(c / 256) * 256 + alphaOf(t)
      })
      v.lit = 'color'
      return v
    },
  },
  'color.rgb': {
    params: ['red', 'green', 'blue', 'transp'],
    pure: true,
    compile(_, a, x) {
      const params = ['red', 'green', 'blue', 'transp']
      need(x, a, params, given(a[3]) ? params : params.slice(0, 3))
      const [r, g, b] = a.map((v) => v.f)
      const tr = or(a[3], 0).f
      const v = numX((m) => {
        const [cr, cg, cb, t] = [r(m), g(m), b(m), tr(m)]
        const sum = cr + cg + cb + t
        return sum !== sum ? nan : pack(channel(cr), channel(cg), channel(cb), alphaOf(t))
      })
      v.lit = 'color'
      return v
    },
  },
  'color.r': channelFn(0),
  'color.g': channelFn(1),
  'color.b': channelFn(2),
  'color.t': channelFn(3),
  'color.from_gradient': colorFn(gradientParams, gradientParams, ([value, bottom, top, from, to]) => (m) => {
    const v = value(m)
    const lo = bottom(m)
    const hi = top(m)
    const p = from(m)
    const q = to(m)
    if (v !== v || !isColor(p) || !isColor(q)) return nan
    const t = hi !== lo ? clamp((v - lo) / (hi - lo), 0, 1) : 0
    const mix = (shift: number) => {
      const a = (Math.trunc(p) >>> shift) & 255
      const b = (Math.trunc(q) >>> shift) & 255
      return round(a + (b - a) * t)
    }
    return pack(mix(24), mix(16), mix(8), mix(0))
  }),
} satisfies Record<string, Bfn>)

// ---------------------------------------------------------------- times

/** The zone a timezone argument names, the exchange's for none. */
function zoneArg(a: Cx, name: string): (m: Machine) => Zone {
  if (!given(a) || isNaX(a)) return (m) => m.env.zone
  if (a.k !== kStr) bad(a.tok, `${name}'s argument timezone must be text`)
  const { s } = a
  let of = ''
  let zone: Zone | null = null
  return (m) => {
    const asked = s(m)
    if (asked === '') return m.env.zone
    if (asked !== of) {
      zone = namedZone(asked)
      of = asked
    }
    return zone ?? m.fail(`${name} does not know the time zone ${quote(asked)}`)
  }
}

/** A timeframe argument's, '' for the chart's own. */
function tfArg(a: Cx, name: string): StrFn {
  if (!given(a) || isNaX(a)) return () => ''
  if (a.k !== kStr) bad(a.tok, `${name}'s timeframe must be text, as in "D"`)
  return a.s
}

/** The timeframe tf, null for the chart's own. */
function chartTF(m: Machine, tf: string, name: string): TF | null {
  if (tf === '' || tf === m.env.period) return null
  return parseTF(tf) ?? m.fail(`${name} does not know the timeframe ${quote(tf)}`)
}

/** time and time_close. */
function timeFn(name: string, closes: boolean): Bfn {
  return {
    params: ['timeframe', 'session', 'timezone'],
    compile(_, a) {
      const tfOf = tfArg(a[0], name)
      if (given(a[1]) && a[1].k !== kStr && !isNaX(a[1])) bad(a[1].tok, `${name}'s argument session must be text, as in "0930-1600"`)
      const session = given(a[1]) && a[1].k === kStr ? a[1].s : null
      const zoneOf = zoneArg(a[2], name)
      return numX((m) => {
        const t = m.T[m.i]
        if (session !== null) {
          const spec = session(m).trim()
          if (spec !== '' && !inSession(t, zoneOf(m), spec)) return nan
        }
        const tf = tfOf(m)
        const p = chartTF(m, tf, name)
        if (p === null) return closes ? t + m.env.intervalMs : t
        const start = periodOf(m, p, t)
        if (!closes) return start
        if (p.unit === 'M') {
          const at = partsOf(start, m.env.zone)
          return m.env.zone.date(at.year, at.month + p.n, 1, 0, 0, 0)
        }
        return start + tfMillis(tf, m.env)
      })
    },
  }
}

const dateParams = ['year', 'month', 'day', 'hour', 'minute', 'second']

/** The first argument's text, or the chart's own symbol. */
function symbolArg(a: Cx, of: (sym: string) => string): Cx {
  if (!given(a) || isNaX(a)) return text((m) => of(m.env.ticker))
  if (a.k !== kStr) bad(a.tok, 'The symbol must be text')
  const { s } = a
  return textX((m) => of(s(m)), a.simple)
}

Object.assign(builtinFuncs, {
  timestamp: {
    params: dateParams,
    compile(_, a, x) {
      if (given(a[0]) && a[0].k === kStr) {
        if (given(a[1])) bad(x.t, 'timestamp with a time zone is not supported: leave it out for the zone of the exchange')
        if (!a[0].konst) bad(x.t, "timestamp's date must be fixed text")
        const t = parseDate(a[0].ks)
        if (t === null) bad(x.t, `timestamp cannot read the date ${quote(a[0].ks)}`)
        return konstX(t)
      }
      need(x, a, dateParams, dateParams.slice(0, 3))
      for (const i of [3, 4, 5]) if (given(a[i])) need(x, a, dateParams, [dateParams[i]])
      const f = a.map((v) => or(v, 0).f)
      const v = numX((m) => {
        const at = f.map((p) => p(m))
        if (at.some((p) => p !== p)) return nan
        const [y, mo, d, h, mi, s] = at.map(toInt)
        const t = m.env.zone.date(y, mo, d, h, mi, s)
        return Math.abs(t) <= 8.64e15 ? t : nan
      })
      v.simple = a.every((p) => !given(p) || p.simple)
      return v
    },
  },
  'timeframe.change': {
    params: ['timeframe'],
    compile(_, a, x) {
      if (!given(a[0])) bad(x.t, 'timeframe.change needs a timeframe, as in "D"')
      const tfOf = tfArg(a[0], 'timeframe.change')
      return numX((m) => {
        const p = chartTF(m, tfOf(m), 'timeframe.change')
        if (m.i === 0 || p === null) return 1
        return flag(periodOf(m, p, m.T[m.i]) !== periodOf(m, p, m.T[m.i - 1]))
      })
    },
  },
  'timeframe.in_seconds': {
    params: ['timeframe'],
    compile(_, a) {
      const tfOf = tfArg(a[0], 'timeframe.in_seconds')
      const v = numX((m) => {
        const tf = tfOf(m)
        return Math.trunc((chartTF(m, tf, 'timeframe.in_seconds') === null ? m.env.intervalMs : tfMillis(tf, m.env)) / 1000)
      })
      v.simple = !given(a[0]) || a[0].simple
      return v
    },
  },
  'timeframe.from_seconds': fn(['seconds'], ['seconds'], (_, [a]) => {
    const { f } = a
    return textX((m) => {
      const v = f(m)
      return v > 0 ? tfFromSeconds(round(v)) : ''
    }, a.simple)
  }),
  time: timeFn('time', false),
  time_close: timeFn('time_close', true),
  'ticker.standard': { params: ['symbol'], compile: (_, a) => symbolArg(a[0], stripHeikin) },
  'ticker.modify': {
    params: ['tickerid', 'session', 'adjustment', 'backadjustment', 'settlement_as_close'],
    compile: (_, a) => symbolArg(a[0], (s) => s),
  },
  'ticker.heikinashi': { params: ['symbol'], compile: (_, a) => symbolArg(a[0], (s) => heikinPrefix + stripHeikin(s)) },
  'ticker.new': {
    params: ['prefix', 'ticker', 'session', 'adjustment'],
    compile(_, a, x) {
      needText(x, a, ['prefix', 'ticker'], ['prefix', 'ticker'])
      const [pre, name] = [a[0].s, a[1].s]
      return textX((m) => {
        const p = pre(m)
        return p === '' ? name(m) : p + ':' + name(m)
      }, a[0].simple && a[1].simple)
    },
  },
} satisfies Record<string, Bfn>)

for (const part of timeParts) {
  builtinFuncs[part] = {
    params: ['time', 'timezone'],
    compile(_, a, x) {
      need(x, a, ['time', 'timezone'], ['time'])
      const at = a[0].f
      const zoneOf = zoneArg(a[1], part)
      return numX((m) => {
        const t = at(m)
        return Math.abs(t) <= 8.64e15 ? timePart(Math.trunc(t), zoneOf(m), part) : nan
      })
    },
  }
}

// ---------------------------------------------------------------- the log

builtinFuncs['runtime.error'] = {
  params: ['message'],
  compile(_, a, x) {
    needText(x, a, ['message'], ['message'])
    const { s } = a[0]
    return voidX((m) => {
      throw new RunError(s(m))
    })
  },
}

for (const level of ['info', 'warning', 'error'] as LogEntry['level'][]) {
  builtinFuncs['log.' + level] = {
    params: ['message', 'arg…'],
    compile(_: Compiler, a, x) {
      if (!given(a[0]) || a[0].k !== kStr) bad(x.t, `${x.fn}'s first argument must be text`)
      const format = a[0].s
      const args = formatArgs(a, x.fn)
      const plain = !args.some(given) // log.info(message) is message as it is
      return voidX((m) => {
        const message = plain ? format(m) : formatText(m, format(m), args)
        m.logs.push({ bar: m.i, level, message })
        if (m.logs.length > maxLogs) m.logs.shift()
      })
    },
  }
}
