// Pine Script engine, a TypeScript port of OpenBar's work/pine.
// MIT License, Copyright (c) 2026 margbug01. See LICENSE-OpenBar.

// request.security on the chart's own market at a longer bar size: the
// chart's bars merged into those of that size, the expression worked out on
// them by a script of its own, and each of the chart's bars given the value of
// the longer bar it is in, as TradingView gives it on bars past.
//
// Another market, or a shorter bar size, takes bars the chart does not have:
// Env.security gives them, and each chart bar is given the value of the newest
// of them closed by the time it closes, never one still forming (lookahead
// off). With lookahead on, a chart bar takes the bar holding its open, as
// TradingView does; with gaps on, a value shows on the chart bar where a new
// bar of the request comes in only, na on the others.

import type { CallX, Expr } from './ast'
import { Compiler } from './compile'
import {
  arrRef, clone, kFloat, kStr, kTuple, Machine, noBar, noRef, numX, Program, Series, seriesBuffer, Sources, textX, tupleX,
  type Cx, type Env, type Scope, type StrFn,
} from './core'
import { bad, CompileError } from './err'
import type { Token } from './lex'
import { nan, truth } from './num'
import { sourceHist, sourceIdx, sourceValue } from './source'
import { dayMs, partsOf, utcMs, Zone } from './zone'

export const heikinPrefix = '__ha__:'

export const stripHeikin = (s: string) => (s.startsWith(heikinPrefix) ? s.slice(heikinPrefix.length) : s)

type Flag = (m: Machine) => boolean

export interface SecCall {
  fn: string
  lower: boolean
  id: number
  /** the expression, run on the longer bars */
  sub: Program
  sym: StrFn
  tf: StrFn
  /** the sub script's buffers of its values: 1, or a tuple's size */
  slots: number[]
  lookahead: Flag
  gaps: Flag
  ignoreSymbol: Flag
  ignoreTF: Flag
  text: boolean
}

/** A SecCall worked out on the bars of a run. */
export class SecRun {
  /** by chart bar, the longer bar it is in */
  of = new Int32Array(0)
  /** how many of them there are */
  count = 0
  sub: Machine
  long = new Series()
  /** partial aggregate before the last chart bar joined it */
  prior: number[] = []
  joined = false
  generation = -1
  lastTime = nan
  tf: string
  sym: string
  /** the bars came from Env.security */
  ext: ExtRun | null = null

  constructor(sym: string, tf: string, sub: Machine) {
    this.sym = sym
    this.tf = tf
    this.sub = sub
  }
}

/** What a request.security took from Env.security on a run. */
interface ExtRun {
  /** as asked of Env.security */
  sym: string
  tf: string
  pending: boolean
  /** the bars as given */
  got: Series
  /** by chart bar: the newest bar closed as it closes, the one holding its
   *  open, and the first opening inside it */
  off: Int32Array
  on: Int32Array
  start: Int32Array
  /** a value was read with lookahead: the newest bar's changes matter */
  lookahead: boolean
  lower: boolean
}

const secParams = ['symbol', 'timeframe', 'expression', 'gaps', 'lookahead', 'ignore_invalid_symbol', 'currency', 'calc_bars_count']
const lowerParams = ['symbol', 'timeframe', 'expression', 'ignore_invalid_symbol', 'currency', 'ignore_invalid_timeframe', 'calc_bars_count']

const no: Flag = () => false

export function security(c: Compiler, x: CallX, sc: Scope): Cx {
  const lower = x.fn === 'request.security_lower_tf'
  const params = lower ? lowerParams : secParams
  const fn = lower ? 'request.security_lower_tf' : 'request.security'
  const given = new Map<string, Expr>()
  let named = false
  x.args.forEach((a, i) => {
    let { name } = a
    if (name === '') {
      if (named) bad(a.t, 'Arguments without a name cannot follow named ones')
      if (i >= params.length) bad(a.t, `${fn} takes at most ${params.length} arguments`)
      name = params[i]
    } else {
      named = true
      if (!params.includes(name)) bad(a.t, `${fn} has no argument named ${name}`)
    }
    if (given.has(name)) bad(a.t, `${fn} is given the argument ${name} twice`)
    given.set(name, a.x)
  })
  const symX = given.get('symbol')
  const tfX = given.get('timeframe')
  const ex = given.get('expression')
  if (!symX || !tfX || !ex) return bad(x.t, `${fn} needs a symbol, a timeframe and an expression`)
  const sym = c.expr(symX, sc)
  if (sym.k !== kStr) bad(symX.t, `${fn}'s symbol must be text, as in "BINANCE:ETHUSDT"`)
  const tf = c.expr(tfX, sc)
  if (tf.k !== kStr) bad(tfX.t, `${fn}'s timeframe must be text, as in "D" or "240"`)
  const call: SecCall = {
    fn, lower, id: c.s.nsec++, sub: new Program(c.s.src), sym: sym.s, tf: tf.s, slots: [], lookahead: no, gaps: no, ignoreSymbol: no, ignoreTF: no, text: false,
  }
  let lookahead = false
  const flag = (name: string): Flag => {
    const a = given.get(name)
    if (!a) return no
    const v = c.expr(a, sc)
    if (v.k !== kFloat || v.ref !== noRef) bad(a.t, `${fn}'s argument ${name} must be true or false`)
    if (name === 'lookahead' && (!v.konst || truth(v.kv))) lookahead = true
    const f = v.f
    return v.konst ? (truth(v.kv) ? () => true : no) : (m) => truth(f(m))
  }
  call.gaps = lower ? no : flag('gaps')
  call.lookahead = lower ? no : flag('lookahead')
  call.ignoreSymbol = flag('ignore_invalid_symbol')
  call.ignoreTF = lower ? flag('ignore_invalid_timeframe') : no
  const currency = given.get('currency')
  if (currency) {
    const v = c.expr(currency, sc)
    if (v.k !== kStr && !(v.k === kFloat && v.konst && v.kv !== v.kv)) bad(currency.t, `${fn}'s argument currency is of the wrong kind`)
    if (v.k === kStr && !(v.konst && v.ks === '')) c.warn(currency.t, `${fn}'s argument currency is ignored: prices are not converted`)
  }
  const count = given.get('calc_bars_count')
  if (count) {
    const v = c.expr(count, sc)
    if (v.k !== kFloat || v.ref !== noRef) bad(count.t, `${fn}'s argument calc_bars_count is of the wrong kind`)
    c.warn(count.t, `${fn}'s argument calc_bars_count is ignored: every bar given is used`)
  }

  // The expression, compiled as a script of its own: its buffers are of the
  // longer bars. What it reads of this script's it reads in outer.
  const sub = call.sub
  sub.declared = true
  sub.version = c.s.version
  const cc = new Compiler(sub)
  cc.funcs = c.funcs
  cc.methods = c.methods
  cc.types = c.types
  cc.enums = c.enums
  cc.prelude = c.prelude
  cc.work = c.work
  cc.outer = sc
  cc.up = c
  const before = c.work.n
  const v = cc.value(ex, cc.global)
  if (lower && [v.ref, ...v.refs].some((r) => r !== noRef)) bad(ex.t, `${fn}'s expression cannot give arrays or objects`)
  const wrong = `${fn}'s expression must be a number, or several as in [a, b]`
  let store
  if (v.k === kStr && lower) {
    call.text = true
    const slot = cc.slot(seriesBuffer, false)
    call.slots = [slot]
    const s = v.s
    store = (m: Machine) => {
      m.buf[slot][m.i] = m.intern(s(m))
    }
  } else if (v.k === kFloat) {
    const slot = cc.slot(seriesBuffer, false)
    call.slots = [slot]
    const f = v.f
    store = (m: Machine) => {
      m.buf[slot][m.i] = f(m)
    }
  } else if (v.k === kTuple) {
    const slots = Array.from({ length: v.n }, () => cc.slot(seriesBuffer, false))
    call.slots = slots
    const tu = v.tu
    store = (m: Machine) => {
      const vals = tu(m)
      for (let j = 0; j < slots.length; j++) m.buf[slots[j]][m.i] = vals[j]
    }
  } else {
    return bad(ex.t, wrong)
  }
  sub.run = { fs: [...cc.preRun, store], at: new Array<number>(cc.preRun.length + 1).fill(x.t.start) }
  cc.finish()
  sub.cost = 1 + Math.trunc((c.work.n - before) / 2)
  for (const w of sub.warnings) if (!c.s.warnings.some((o) => o.message === w.message)) c.s.warnings.push(w)
  c.s.globalTail ||= sub.globalTail
  c.s.lastHistory ||= sub.lastHistory
  // Prior-bar expressions stay fixed within a developing bucket. Nested
  // lookahead can still repaint that history, so retain its invalidation.
  c.s.securityLookahead ||= (lookahead && !v.past) || sub.securityLookahead
  if (lower) {
    c.s.arrays = true
    const ref = arrRef(call.text ? 'string' : v.lit !== '' ? v.lit : v.bool ? 'bool' : 'float')
    if (v.k !== kTuple) {
      const out = numX((m) => secArrays(m, call)[0])
      out.ref = ref
      return out
    }
    const out = tupleX(v.n, (m) => secArrays(m, call))
    out.refs = call.slots.map(() => ref)
    return out
  }
  if (v.k === kFloat) {
    const slot = call.slots[0]
    const out = numX((m) => {
      const r = securityRun(m, call)
      const k = barFor(m, r, call)
      return k < 0 ? nan : r.sub.buf[slot][k]
    })
    out.bool = v.bool
    out.ref = v.ref
    return out
  }
  const row = new Array<number>(v.n).fill(nan)
  const out = tupleX(v.n, (m) => {
    const r = securityRun(m, call)
    const k = barFor(m, r, call)
    for (let j = 0; j < row.length; j++) row[j] = k < 0 ? nan : r.sub.buf[call.slots[j]][k]
    return row
  })
  out.refs = v.refs
  out.bools = v.bools
  return out
}

/** A name read by request.security's expression from the script around it: a
 *  constant, a simple input, an input.source evaluated on the longer bars, or
 *  an immutable top-level series recomputed on them. */
export function outerName(c: Compiler, t: Token): Cx | null {
  let v = null
  let hops = 0 // how many machines up the variable is
  for (let at: Compiler | null = c; at !== null && at.outer !== null && v === null; at = at.up) {
    hops++
    v = at.outer.find(t.text)
  }
  if (v === null) return null
  if (v.konst !== null) {
    const k = clone(v.konst)
    k.tok = t
    return k
  }
  if (v.inputSrc >= 0) {
    const j = v.inputSrc
    const out = numX((m) => sourceValue(m, m.i, Sources[sourceIdx(m.root.inputs[j])]))
    out.hist = (m, k) => sourceHist(m, k, Sources[sourceIdx(m.root.inputs[j])])
    out.tok = t
    return out
  }
  if (v.simple && (v.k === kFloat || v.k === kStr)) {
    const slot = v.slot
    const up = (m: Machine) => {
      let p = m
      for (let i = 0; i < hops && p.parent !== null; i++) p = p.parent
      return p
    }
    const out = v.k === kStr ? textX((m) => up(m).str[slot], true) : numX((m) => up(m).regs[slot])
    out.simple = true
    out.bool = v.bool
    out.ref = v.ref
    out.tok = t
    return out
  }
  if (v.init !== null && !c.inOuter.has(t.text)) {
    c.inOuter.add(t.text)
    try {
      const fn = c.declare({ k: 'decl', t: { ...t, start: v.tok.start, end: v.tok.end }, mode: '', typ: '', name: t.text, x: v.init })
      c.preRun.push(fn)
      return c.name(t, c.global)
    } catch (e) {
      if (!(e instanceof CompileError)) throw e
    } finally {
      c.inOuter.delete(t.text)
    }
  }
  return bad(t, `${t.text} in request.security is worked out on the chart's bars and cannot be moved to another timeframe yet`)
}

/** The bar of the request's that call gives the bar m is on, -1 for none. */
function barFor(m: Machine, r: SecRun, call: SecCall): number {
  const lookahead = call.lookahead(m)
  const gaps = call.gaps(m)
  const { i } = m
  const e = r.ext
  if (e !== null) {
    if (e.pending) return -1
    if (lookahead) e.lookahead = true
    const at = lookahead ? e.on : e.off
    const k = at[i]
    return gaps && i > 0 && at[i - 1] === k ? -1 : k
  }
  const k = ownBar(m, r, i, lookahead)
  return gaps && ownBar(m, r, i - 1, lookahead) === k ? -1 : k
}

function ownBar(m: Machine, r: SecRun, i: number, lookahead: boolean): number {
  if (i < 0) return -1
  const k = r.of[i]
  return !lookahead && i < m.n - 1 && r.of[i + 1] === k ? k - 1 : k
}

function securityRun(m: Machine, call: SecCall): SecRun {
  const tf = call.tf(m)
  const sym = call.sym(m)
  let r = m.secs.get(call.id)
  if (r === undefined || r.generation !== m.generation || r.tf !== tf || r.sym !== sym) {
    if (tf !== '' && tf !== m.env.period && parseTF(tf) === null) m.fail(`${call.fn} doesn't know the timeframe "${tf}"`)
    const ext = externalOf(m, sym, tf)
    r = ext ? secExternal(m, call, r, tf, sym, ext.sym, ext.tf) : secRun(m, call, r, tf, sym)
    m.secs.set(call.id, r)
  }
  return r
}

/** Copies the closed intrabars within this chart bar into arrays owned by the
 *  parent machine. Texts are interned again in that machine. */
function secArrays(m: Machine, call: SecCall): number[] {
  const tf = call.tf(m)
  const invalid = (tf !== '' && parseTF(tf) === null) || tfMillis(tf, m.env) > m.env.intervalMs
  if (invalid) {
    if (!call.ignoreTF(m)) m.fail(`${call.fn}'s timeframe ${tf} must be valid and not longer than the chart's, ${m.env.period}`)
    return call.slots.map(() => nan)
  }
  const r = securityRun(m, call)
  const e = r.ext
  let first = 0
  let last = -1
  if (e !== null) {
    if (!e.pending) {
      first = e.start[m.i]
      last = e.off[m.i]
    }
  } else if (m.i < m.n - 1 || m.env.lastClosed) {
    first = last = r.of[m.i]
  }
  const closes = chartClose(m, m.i)
  return call.slots.map((slot) => {
    const values: number[] = []
    for (let k = first; k <= last; k++) {
      if (e !== null && barEnd(r.long.T[k], e.tf, m.env) > closes) continue
      const v = r.sub.buf[slot][k]
      values.push(call.text ? m.intern(r.sub.text(v)) : v)
    }
    return m.newArray(values, false)
  })
}

const grownInts = (a: Int32Array, n: number): Int32Array => {
  if (a.length >= n) return a
  const g = new Int32Array(a.length === 0 ? n + 16 : n + (n >> 2) + 64)
  g.set(a)
  return g
}

/** Merges the chart's bars into call's longer ones and runs its expression on
 *  them. */
function secRun(m: Machine, call: SecCall, r: SecRun | undefined, rawTF: string, rawSym: string): SecRun {
  const heikin = rawSym.startsWith(heikinPrefix)
  const { bars, n } = m
  const { T, H, L, C, V } = bars
  let from = 0
  let dirty = 0
  if (
    r !== undefined && r.ext === null && r.tf === rawTF && r.sym === rawSym && r.generation + 1 === m.generation &&
    m.secFrom > 0 && r.count === m.secFrom + 1 && T[m.secFrom] === r.lastTime
  ) {
    from = m.secFrom
    dirty = r.of[from]
  } else {
    r = new SecRun(rawSym, rawTF, new Machine(call.sub, m))
  }
  r.of = grownInts(r.of, n)
  r.generation = m.generation
  r.count = n
  r.lastTime = T[n - 1]
  let tf = rawTF
  if (tf === m.env.period || tfMillis(tf, m.env) <= m.env.intervalMs) tf = '' // the chart's own bars
  const unit = tf === '' ? null : parseTF(tf)
  const long = r.long
  let count = dirty
  let key = noBar
  if (from > 0 && r.joined) {
    long.resize(count + 1)
    const p = r.prior
    long.set(count++, p[0], p[1], p[2], p[3], p[4], p[5])
    key = unit ? periodOf(m, unit, T[from]) : T[from]
  }
  m.budget.spend(n - from)
  long.resize(count + n - from)
  for (let i = from; i < n; i++) {
    const k = unit ? periodOf(m, unit, T[i]) : T[i]
    const j = count - 1
    if (i === n - 1) {
      r.joined = count > 0 && key === k
      if (r.joined) r.prior = [long.T[j], long.O[j], long.H[j], long.L[j], long.C[j], long.V[j]]
    }
    if (count === 0 || k !== key) {
      key = k
      long.copyBar(count++, bars, i)
    } else {
      long.H[j] = Math.max(long.H[j], H[i])
      long.L[j] = Math.min(long.L[j], L[i])
      long.C[j] = C[i]
      long.V[j] += V[i]
    }
    r.of[i] = count - 1
  }
  long.resize(count)
  if (heikin) heikinAshi(long, long, dirty)
  let env = m.env
  if (tf !== '') env = { ...env, period: tf, intervalMs: tfMillis(tf, m.env), lastClosed: false }
  runSub(r.sub, long, dirty, env)
  return r
}

function runSub(sub: Machine, bars: Series, from: number, env: Env) {
  sub.run(bars, from, env, (i) => secsChanged(sub, env, bars.T[i]))
  if (sub.err !== null) {
    const e = sub.err
    if (!e.message.startsWith('request.security: ')) e.message = 'request.security: ' + e.message
    e.bar = -1 // of its own bars: the chart's is known where it is called
    throw e
  }
}

// ---------------------------------------------------------------- others' bars

/** The market and the bar size request.security asks for when the chart's bars
 *  cannot give them, null for the chart's own market at its bar size or a
 *  longer one. */
function externalOf(m: Machine, rawSym: string, rawTF: string): { sym: string; tf: string } | null {
  const { env } = m
  const sym = stripHeikin(rawSym).trim()
  const tf = rawTF === '' ? env.period : rawTF
  const same = (o: string) => o !== '' && sym.toUpperCase() === o.toUpperCase()
  if (sym === '' || same(env.ticker) || same(env.name)) {
    if (tf === env.period || tfMillis(tf, env) >= env.intervalMs) return null
    return { sym: env.ticker, tf }
  }
  return { sym, tf }
}

const empty = new Series()

/** Works call out on the bars Env.security gives for sym and tf. */
function secExternal(m: Machine, call: SecCall, r: SecRun | undefined, rawTF: string, rawSym: string, sym: string, tf: string): SecRun {
  const ask = m.env.security
  if (ask === null) return m.fail(`${call.fn} needs ${sym}'s ${tf} bars, and nothing here can load them`)
  let got = ask(sym, tf)
  if (r === undefined || r.ext === null || r.tf !== rawTF || r.sym !== rawSym) {
    r = new SecRun(rawSym, rawTF, new Machine(call.sub, m))
    const none = new Int32Array(0)
    r.ext = { sym, tf, pending: false, got: empty, off: none, on: none, start: none, lookahead: false, lower: call.lower }
  }
  r.generation = m.generation
  const e = r.ext!
  if (got === null) {
    e.pending = true
    e.got = empty
    return r
  }
  if (got.n === 0) {
    if (!call.lower && !call.ignoreSymbol(m)) m.fail(`${call.fn} could not get ${sym}'s ${tf} bars: there are none`)
    e.pending = false
    e.got = empty
    align(m, e, empty)
    return r
  }
  if (call.lower) got = byTime(got)
  let from = 0
  const had = e.got
  const last = got.n - 1
  if (!e.pending && had.n === got.n && got.T[0] === had.T[0] && (last < 1 || got.same(last - 1, had, last - 1)) && got.T[last] === had.T[last]) {
    from = got.same(last, had, last) ? got.n : last
  }
  if (from < got.n) {
    const { long } = r
    long.resize(got.n)
    m.budget.spend(got.n - from)
    for (let i = from; i < got.n; i++) long.copyBar(i, got, i)
    if (rawSym.startsWith(heikinPrefix)) heikinAshi(long, got, from)
    const colon = sym.indexOf(':')
    runSub(r.sub, long, from, {
      ...m.env,
      ticker: sym,
      name: sym.slice(colon + 1),
      prefix: colon < 0 ? '' : sym.slice(0, colon),
      period: tf,
      intervalMs: tfMillis(tf, m.env),
      lastClosed: false,
    })
  }
  e.pending = false
  e.got = got
  align(m, e, r.long)
  return r
}

/** Makes long's bars from from on the Heikin-Ashi candles of raw. */
function heikinAshi(long: Series, raw: Series, from: number) {
  for (let i = from; i < long.n; i++) {
    const o = raw.O[i]
    const h = raw.H[i]
    const l = raw.L[i]
    const c = raw.C[i]
    const haC = (o + h + l + c) / 4
    const haO = i > 0 ? (long.O[i - 1] + long.C[i - 1]) / 2 : (o + c) / 2
    long.O[i] = haO
    long.C[i] = haC
    long.H[i] = Math.max(h, haO, haC)
    long.L[i] = Math.min(l, haO, haC)
  }
}

/** Finds, for each chart bar, the newest of ext closed by the time it closes,
 *  and the one holding its open. A bar closes as the next opens or its length
 *  after its open, whichever is first; the chart's newest bar, while it forms,
 *  sees only bars known closed: those a newer one followed, or closed by its
 *  open. */
function align(m: Machine, e: ExtRun, ext: Series) {
  const { n, T } = m
  e.off = grownInts(e.off, n)
  e.on = grownInts(e.on, n)
  if (e.lower) e.start = grownInts(e.start, n)
  const end = (k: number) => {
    const t = barEnd(ext.T[k], e.tf, m.env)
    return k + 1 < ext.n ? Math.min(t, ext.T[k + 1]) : t
  }
  let k = -1
  let h = -1
  let start = 0
  m.budget.spend(n)
  for (let i = 0; i < n; i++) {
    const closes = chartClose(m, i)
    while (k + 1 < ext.n && end(k + 1) <= closes) k++
    while (h + 1 < ext.n && ext.T[h + 1] <= T[i]) h++
    let off = k
    if (i === n - 1 && !m.env.lastClosed && off === ext.n - 1 && off >= 0 && end(off) > T[i]) off--
    e.off[i] = off
    e.on[i] = h
    if (e.lower) {
      while (start < ext.n && ext.T[start] < T[i]) start++
      e.start[i] = start
    }
  }
}

function chartClose(m: Machine, i: number): number {
  const closes = barEnd(m.T[i], m.env.period, m.env)
  return i + 1 < m.n ? Math.min(closes, m.T[i + 1]) : closes
}

/** bars, by their time when they are not. */
function byTime(bars: Series): Series {
  let sorted = true
  for (let i = 1; i < bars.n && sorted; i++) sorted = bars.T[i - 1] <= bars.T[i]
  if (sorted) return bars
  const order = Array.from({ length: bars.n }, (_, i) => i).sort((a, b) => bars.T[a] - bars.T[b])
  const out = new Series(bars.n)
  out.resize(bars.n)
  order.forEach((from, i) => out.copyBar(i, bars, from))
  return out
}

/** Whether the bars Env.security gives a request of the last run have changed
 *  in a way the chart's bars before the one opening at open would see: then
 *  the script runs again from the first bar. */
export function secsChanged(m: Machine, env: Env, open: number): boolean {
  for (const r of m.secs.values()) {
    const e = r.ext
    if (e === null) continue
    if (e.pending || env.security === null) return true
    let got = env.security(e.sym, e.tf)
    if (got === null || got.n !== e.got.n) return true
    if (got === e.got || got.n === 0) continue
    const had = e.got
    const last = got.n - 1
    if (e.lower) {
      got = byTime(got)
      // The newest intrabar moves with every tick; only the chart bar it opens
      // in sees it.
      for (let i = 0; i < last; i++) if (!got.same(i, had, i)) return true
      if (!got.same(last, had, last) && Math.min(got.T[last], had.T[last]) < open) return true
      continue
    }
    if (got.T[0] !== had.T[0] || (last > 0 && !got.same(last - 1, had, last - 1))) return true
    if (e.lookahead && !got.same(last, had, last)) return true
  }
  return false
}

// ---------------------------------------------------------------- timeframes

export interface TF {
  n: number
  /** '' for minutes, else S, D, W or M */
  unit: string
}

const parsed = new Map<string, TF | null>()

/** Reads a timeframe as Pine writes it, null for one it does not know. */
export function parseTF(tf: string): TF | null {
  let v = parsed.get(tf)
  if (v === undefined) {
    v = parseTF1(tf)
    if (parsed.size > 1000) parsed.clear()
    parsed.set(tf, v)
  }
  return v
}

function parseTF1(tf: string): TF | null {
  const m = /^(\d{0,9})([a-zA-Z]?)$/.exec(tf.trim())
  if (!m || (m[1] === '' && m[2] === '')) return null
  const n = m[1] === '' ? 1 : Number(m[1])
  if (n <= 0) return null
  switch (m[2]) {
    case '':
    case 'm':
      return { n, unit: '' }
    case 'h':
    case 'H':
      return { n: n * 60, unit: '' }
    case 's':
    case 'S':
      return { n, unit: 'S' }
    case 'd':
    case 'D':
      return { n, unit: 'D' }
    case 'w':
    case 'W':
      return { n, unit: 'W' }
    case 'M':
      return { n, unit: 'M' }
  }
  return null
}

const daySeconds = 86_400

/** The timeframe of bars sec seconds long. */
export function tfFromSeconds(sec: number): string {
  const of = (n: number, unit: string) => (n > 1 ? n : '') + unit
  if (sec <= 0) return ''
  if (sec < 60) return sec + 'S'
  if (sec % (30 * daySeconds) === 0) return of(sec / (30 * daySeconds), 'M')
  if (sec % (7 * daySeconds) === 0) return of(sec / (7 * daySeconds), 'W')
  if (sec % daySeconds === 0) return of(sec / daySeconds, 'D')
  return String(Math.max(Math.trunc(sec / 60), 1))
}

/** The chart's name for a bar size as Pine writes it: '60' is '1h', '5' '5m',
 *  'D' '1d', '15S' '15s', 'W' '1w', '3M' '3M'; '' for one it does not know. */
export function intervalOf(tf: string): string {
  const p = parseTF(tf)
  if (p === null) return ''
  const { n, unit } = p
  if (unit === '') {
    if (n % 1440 === 0) return n / 1440 + 'd'
    return n % 60 === 0 ? n / 60 + 'h' : n + 'm'
  }
  return n + (unit === 'M' ? 'M' : unit.toLowerCase())
}

/** Pine's name for the chart's bar size: '1h' is '60', '1d' 'D'. */
export function periodName(interval: string): string {
  const m = /^(\d+)\s*([a-zA-Z]+)$/.exec(interval.trim())
  if (!m) return interval
  const n = Number(m[1])
  const of = (unit: string) => (n > 1 ? n : '') + unit
  switch (m[2]) {
    case 's':
    case 'S':
      return n + 'S'
    case 'm':
    case 'min':
      return String(n)
    case 'h':
    case 'H':
      return n % 24 === 0 ? (n > 24 ? n / 24 : '') + 'D' : String(n * 60)
    case 'd':
    case 'D':
      return of('D')
    case 'w':
    case 'W':
      return of('W')
    case 'M':
    case 'mo':
      return of('M')
  }
  return interval
}

/** When the bar of tf opening at t closes: a month's at the same day of the
 *  month after, the others tfMillis on. */
function barEnd(t: number, tf: string, env: Env): number {
  const p = parseTF(tf)
  if (p !== null && p.unit === 'M') {
    const at = partsOf(t, Zone.utc)
    return utcMs(at.year, at.month + p.n, at.day, at.hour, at.minute, at.second) + at.ms
  }
  return t + tfMillis(tf, env)
}

/** How long a bar of tf is; the chart's for ''. */
export function tfMillis(tf: string, env: Env): number {
  const p = parseTF(tf)
  if (p === null) return env.intervalMs
  switch (p.unit) {
    case '':
      return p.n * 60_000
    case 'S':
      return p.n * 1000
    case 'D':
      return p.n * dayMs
    case 'W':
      return p.n * 7 * dayMs
  }
  return p.n * 30 * dayMs
}

/** When the period p the bar opening at t is in starts. */
export function periodOf(m: Machine, p: TF, t: number): number {
  const { zone } = m.env
  const floor = (v: number, span: number) => Math.trunc(v / span) * span
  switch (p.unit) {
    case 'S':
      return floor(t, p.n * 1000)
    case '':
      return floor(t, p.n * 60_000)
    case 'D': {
      const d = m.dayOf(t)
      return p.n === 1 ? d : floor(d, p.n * dayMs)
    }
    case 'W': {
      const at = partsOf(t, zone)
      const monday = zone.date(at.year, at.month, at.day - ((at.weekday + 6) % 7), 0, 0, 0)
      return p.n === 1 ? monday : floor(monday, p.n * 7 * dayMs)
    }
  }
  const at = partsOf(t, zone)
  return zone.date(at.year, Math.trunc((at.month - 1) / p.n) * p.n + 1, 1, 0, 0, 0)
}

