// Pine Script engine, a TypeScript port of OpenBar's work/pine.
// MIT License, Copyright (c) 2026 margbug01. See LICENSE-OpenBar.

// compile and createRunner: the engine as types.ts has it.

import { compileSource } from './compile'
import { Machine, Series, Sources, type Env, type Input, type Program } from './core'
import { CompileError, lineCol, RunError } from './err'
import { clamp, cssColor, fromCss, nan, numText, truth } from './num'
import { hlineDefs, Output, plotDefs, settingsOf } from './output'
import { intervalOf, parseTF, periodName, secsChanged, tfMillis } from './security'
import type { Bar, CompileResult, InputDef, InputValue, PineError, RunEnv, Runner, RunResult, Script, SecurityNeed } from './types'
import { namedZone, Zone } from './zone'

/** How long a run may take before it is stopped. */
const runMs = 4000

const programs = new WeakMap<Script, Program>()

export function compile(source: string): CompileResult {
  let s: Program
  try {
    s = compileSource(source)
  } catch (e) {
    if (!(e instanceof CompileError)) throw e
    return { ok: false, errors: [errorAt(source, e)] }
  }
  const probe = defaults(s)
  const script: Script = {
    kind: s.isStrategy ? 'strategy' : 'indicator',
    title: s.title,
    shortTitle: s.short,
    overlay: s.overlay,
    format: s.format,
    precision: s.precision >= 0 ? s.precision : null,
    inputs: s.inputs.map((v, j) => inputDef(v, j, probe)),
    plots: plotDefs(s, probe),
    hlines: hlineDefs(s, probe),
    alerts: s.alerts.map((a) => ({ ...a })),
    strategy: s.strategy ? settingsOf(s.strategy, '') : null,
    source,
  }
  programs.set(script, s)
  return { ok: true, script, warnings: s.warnings.map((w) => errorAt(source, w)) }
}

function errorAt(src: string, e: CompileError): PineError {
  return { message: e.message, ...lineCol(src, e.start) }
}

const plainEnv: Env = {
  bg: 0x131722ff, fg: 0xffffffff, tick: 0.01, ticker: '', name: '', prefix: '', type: 'crypto', currency: '', description: '', intervalMs: 86_400_000,
  period: 'D', zone: Zone.utc, dayOf: null, lastClosed: true, tradeFrom: 0, tradeTo: 0, security: () => new Series(),
}

/** A run on one bar with every input at its default, which tells the offsets,
 *  widths and levels that go by the inputs; null when it fails. */
function defaults(s: Program): Machine | null {
  const m = new Machine(s, null)
  const bar = new Series()
  bar.resize(1)
  bar.set(0, Date.UTC(2024, 0, 1), 100, 101, 99, 100, 1000)
  readInputs(m, {})
  m.budget.start(200)
  m.run(bar, 0, plainEnv, () => false)
  return m.err === null ? m : null
}

// ---------------------------------------------------------------- inputs

export const inputID = (j: number) => `in_${j}`

function inputDef(v: Input, j: number, probe: Machine | null): InputDef {
  const d: InputDef = { id: inputID(j), kind: v.kind, title: v.title, def: defaultOf(v, probe) }
  if (v.min === v.min) d.min = v.min
  if (v.max === v.max) d.max = v.max
  if (v.step === v.step) d.step = v.step
  if (v.fields) d.options = v.fields.map((f) => ({ value: f.name, label: f.label }))
  else if (v.options) d.options = v.options.map((value) => ({ value, label: value }))
  else if (v.numOptions) {
    d.options = v.numOptions.map((n) => {
      const value = valueOf(v, n)
      return { value, label: v.kind === 'color' ? String(value) : numText(n) }
    })
  }
  if (v.tooltip !== '') d.tooltip = v.tooltip
  if (v.group !== '') d.group = v.group
  if (v.inline !== '') d.inline = v.inline
  return d
}

/** A number the machine has for an input, as the chart does. */
function valueOf(v: Input, n: number): InputValue {
  switch (v.kind) {
    case 'bool':
      return truth(n)
    case 'color':
      return cssColor(n) ?? 'rgba(0,0,0,0)'
    case 'source':
      return Sources[n] ?? 'close'
    case 'enum':
      return v.fields?.find((f) => f.value === n)?.name ?? ''
  }
  return n === n ? n : 0
}

function defaultOf(v: Input, probe: Machine | null): InputValue {
  if (v.text !== null) return v.text
  if (v.late === null) return valueOf(v, v.def)
  try {
    return probe ? valueOf(v, v.late(probe)) : 0
  } catch {
    return 0
  }
}

/** Sets m's inputs to values, those missing or that an input does not take to
 *  their defaults. Returns whether any changed. */
function readInputs(m: Machine, values: Record<string, InputValue>): boolean {
  let changed = m.inputs.length !== m.s.inputs.length
  m.s.inputs.forEach((v, j) => {
    const given = Object.hasOwn(values, inputID(j)) ? values[inputID(j)] : undefined
    if (v.text !== null) {
      const t = typeof given === 'string' && (v.options === null || v.options.includes(given)) ? given : v.text
      if (m.inputTexts[j] !== t) changed = true
      m.inputTexts[j] = t
      m.inputs[j] = nan
      return
    }
    m.inputTexts[j] = ''
    const n = given === undefined ? v.def : numberOf(v, given)
    if (!Object.is(m.inputs[j], n)) changed = true
    m.inputs[j] = n
  })
  return changed
}

function numberOf(v: Input, given: InputValue): number {
  let n = nan
  switch (v.kind) {
    case 'bool':
      if (typeof given === 'boolean') n = given ? 1 : 0
      return n === n ? n : v.def
    case 'color':
      if (typeof given === 'string') n = fromCss(given) ?? nan
      return n === n ? n : v.def
    case 'source':
      n = Sources.indexOf(String(given))
      return n >= 0 ? n : v.def
    case 'enum':
      return v.fields?.find((f) => f.name === given)?.value ?? v.def
  }
  n = typeof given === 'number' ? given : typeof given === 'string' && given.trim() !== '' ? Number(given) : nan
  if (n !== n) return v.def
  if (v.kind === 'int' || v.kind === 'time') n = Math.trunc(n)
  if (v.numOptions !== null) return v.numOptions.includes(n) ? n : v.def
  if (v.min === v.min || v.max === v.max) n = clamp(n, v.min === v.min ? v.min : -Infinity, v.max === v.max ? v.max : Infinity)
  return n
}

// ---------------------------------------------------------------- running

/** The bars a request.security was given, kept while they stay the same. */
interface Asked {
  need: SecurityNeed
  /** null while it loads */
  got: Series | null
  /** the update it was last read on */
  at: number
}

/** Brings kept up to bars, from the first that differs, which it returns:
 *  their number when none does. kept.n is then that of bars. */
function sync(kept: Series, bars: readonly Bar[]): number {
  const n = bars.length
  const both = Math.min(n, kept.n)
  let i = 0
  const { T, O, H, L, C, V } = kept
  for (; i < both; i++) {
    const b = bars[i]
    if (T[i] !== b.t || !eq(C[i], b.c) || !eq(H[i], b.h) || !eq(L[i], b.l) || !eq(O[i], b.o) || !eq(V[i], b.v)) break
  }
  const from = i
  kept.resize(n)
  for (; i < n; i++) {
    const b = bars[i]
    kept.set(i, b.t, b.o, b.h, b.l, b.c, b.v)
  }
  return from
}

const eq = (a: number, b: number) => a === b || (a !== a && b !== b)

class PineRunner implements Runner {
  readonly script: Script
  private readonly s: Program
  private m: Machine
  private out: Output
  /** a copy of the chart's bars: the chart changes its own in place */
  private readonly bars = new Series()
  private ran = false
  private updates = 0
  private readonly asked = new Map<string, Asked>()
  private need: ((need: SecurityNeed) => Bar[] | null) | undefined
  private symbol = ''

  constructor(script: Script, s: Program) {
    this.script = script
    this.s = s
    this.m = new Machine(s, null)
    this.out = new Output(s)
  }

  update(bars: Bar[], env: RunEnv): RunResult {
    this.updates++
    this.need = env.security
    if (env.symbol !== this.symbol) {
      this.asked.clear()
      this.symbol = env.symbol
    }
    const had = this.bars.n
    const first = sync(this.bars, bars)
    const { n } = this.bars
    const last = this.m
    const e = this.envOf(env)
    const inputs = readInputs(last, env.inputs ?? {})
    // Whether all but the newest bar the last run saw is as it was.
    const same = this.ran && !inputs && last.sameEnv(e) && first >= Math.min(had, n) - 1 && n >= had
    const asked = this.reread()
    if (same && first === n && n === had && last.env.lastClosed === e.lastClosed && !asked) return this.out.result
    if (last.err !== null) {
      // One stopped for its time or memory would be again.
      if (same && last.budget.expired) return this.out.result
      this.m = new Machine(this.s, null)
      this.out = new Output(this.s)
      readInputs(this.m, env.inputs ?? {})
    }
    const { m } = this
    const from = !same || last !== m || last.err !== null ? 0 : Math.min(first, Math.max(n - 1, 0))
    m.budget.start(runMs)
    m.run(this.bars, from, e, (i) => secsChanged(m, e, this.bars.T[i]))
    this.ran = true
    const { result } = this.out
    this.out.update(m)
    result.needs = this.needs()
    result.error = m.err === null ? null : this.errorOf(m.err)
    return result
  }

  private errorOf(e: RunError): PineError {
    const message = e.bar >= 0 ? `${e.message} (on bar ${e.bar})` : e.message
    return { message, ...(e.start < 0 ? { line: 0, col: 0 } : lineCol(this.script.source, e.start)) }
  }

  /** The chart's environment as the machine has it. */
  private envOf(env: RunEnv): Env {
    const colon = env.symbol.indexOf(':')
    const period = periodName(env.interval)
    const { T, n } = this.bars
    const e: Env = {
      ...plainEnv,
      bg: (env.bg !== undefined ? fromCss(env.bg) : null) ?? plainEnv.bg,
      fg: (env.fg !== undefined ? fromCss(env.fg) : null) ?? plainEnv.fg,
      tick: env.mintick,
      ticker: env.symbol,
      name: env.symbol.slice(colon + 1),
      prefix: colon < 0 ? '' : env.symbol.slice(0, colon),
      type: env.type,
      currency: env.currency,
      description: env.description ?? '',
      period,
      zone: zoneOf(env.timezone),
      lastClosed: env.lastClosed !== false,
      tradeFrom: 0,
      tradeTo: Infinity,
      security: (sym, tf) => this.series(sym, tf),
    }
    e.intervalMs = parseTF(period) === null ? spacing(this.bars) : tfMillis(period, e)
    if (this.s.isStrategy) {
      if (env.from !== undefined) e.tradeFrom = after(T, n, env.from - 1)
      if (env.to !== undefined && (n === 0 || T[n - 1] > env.to)) e.tradeTo = after(T, n, env.to)
    }
    return e
  }

  /** The bars of sym at tf, null while they load; each asked for once an
   *  update. */
  private series(sym: string, tf: string): Series | null {
    const symbol = sym === this.symbol ? '' : sym
    const key = symbol + '\n' + tf
    let a = this.asked.get(key)
    if (a === undefined) this.asked.set(key, (a = { need: { symbol, interval: intervalOf(tf) }, got: null, at: 0 }))
    if (a.at !== this.updates) this.read(a)
    return a.got
  }

  private read(a: Asked): boolean {
    a.at = this.updates
    const was = a.got
    const bars = this.need?.(a.need) ?? null
    if (bars === null) {
      a.got = null
    } else if (was === null || !sameBars(was, bars)) {
      a.got = new Series()
      sync(a.got, bars)
    }
    return a.got !== was
  }

  /** Reads what the last run asked for again. Returns whether any of it
   *  changed. */
  private reread(): boolean {
    let changed = false
    for (const a of this.asked.values()) if (this.read(a)) changed = true
    return changed
  }

  /** What was asked for and is not there yet. */
  private needs(): SecurityNeed[] {
    return [...this.asked.values()].filter((a) => a.got === null).map((a) => a.need)
  }
}

function sameBars(s: Series, bars: readonly Bar[]): boolean {
  if (s.n !== bars.length) return false
  for (let i = s.n - 1; i >= 0; i--) {
    const b = bars[i]
    if (s.T[i] !== b.t || !eq(s.C[i], b.c) || !eq(s.H[i], b.h) || !eq(s.L[i], b.l) || !eq(s.O[i], b.o) || !eq(s.V[i], b.v)) return false
  }
  return true
}

/** The first bar opening after t. */
function after(T: Float64Array, n: number, t: number): number {
  let lo = 0
  let hi = n
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (T[mid] > t) hi = mid
    else lo = mid + 1
  }
  return lo
}

const zones = new Map<string, Zone>()

/** The exchange's zone, the same one for the same name. */
function zoneOf(name: string): Zone {
  let z = zones.get(name)
  if (z === undefined) zones.set(name, (z = Zone.load(name) ?? namedZone(name) ?? Zone.utc))
  return z
}

/** The usual time from a bar to the next, for an interval of no known length. */
function spacing(bars: Series): number {
  let least = Infinity
  for (let i = Math.max(1, bars.n - 50); i < bars.n; i++) least = Math.min(least, bars.T[i] - bars.T[i - 1])
  return least > 0 && least < Infinity ? least : 86_400_000
}

export function createRunner(script: Script): Runner {
  let s = programs.get(script)
  if (s === undefined) {
    // A copy, as one sent to a worker is.
    s = compileSource(script.source)
    programs.set(script, s)
  }
  return new PineRunner(script, s)
}
