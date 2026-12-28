import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createRunner } from '../../src/pine/index'
import { Series, Sources, StyleBars, StyleCandles, StyleStep, StyleStepDiamond, type Env, type Machine, type Program } from '../../src/pine/core'
import { cssColor } from '../../src/pine/num'
import type { Bar, InputValue, RunEnv, Runner, Script } from '../../src/pine/types'
import { namedZone, Zone } from '../../src/pine/zone'
import { parseBars, synthetic, type Spec } from './bars'

/** What the Go engine made of a script: its error (err: line, column, message),
 *  what it declares (decl) and what a run on bars gave (run). Series are
 *  written as text, "v*n" being v n times over and ~ na, to 12 digits; of long
 *  runs every step-th bar and the last ten are kept, of drawings the newest
 *  120. The generator ran OpenBar's own work/pine over the scripts of
 *  src/pine/scripts (scripts.jsonl), snippets written for this port
 *  (extra.jsonl) and those of its Go tests (runs.jsonl, compile.jsonl), with
 *  Greek letters where those had Chinese ones. */
export interface Case {
  n: string
  src?: string
  key?: string
  err?: [number, number, string]
  decl?: Record<string, any>
  bars?: Spec | string
  env?: {
    tick?: number; ticker?: string; ms: number; period: string; loc?: string; closed?: boolean; from?: number; bg?: number; fg?: number
    sec?: { sym: string; tf: string; bars: string }[]
    days?: boolean
  }
  in?: (number | null)[]
  step?: number
  run?: Record<string, any>
}

const dir = join(import.meta.dir, 'golden')

export function load(name: string): Case[] {
  return readFileSync(join(dir, name), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l) as Case)
}

let rows: Record<string, string> | null = null

export function barsOf(b: Spec | string): Bar[] {
  if (typeof b !== 'string') return synthetic(b)
  rows ??= JSON.parse(readFileSync(join(dir, 'bars.json'), 'utf8')) as Record<string, string>
  return parseBars(rows[b])
}

// ---------------------------------------------------------------- running a case

type Inside = Runner & { m: Machine; s: Program; envOf: (e: RunEnv) => Env }

const fixedKinds = new Set(['time', 'session', 'symbol', 'text'])
/** What the Go engine offers for input.timeframe; here any may be typed. */
const timeframes = ['', '1', '3', '5', '15', '30', '45', '60', '120', '180', '240', '360', '720', 'D', '2D', '3D', 'W', 'M']

/** The inputs the generator gave by place, as the chart gives them. */
export function inputsOf(script: Script, values: (number | null)[]): Record<string, InputValue> {
  const out: Record<string, InputValue> = {}
  script.inputs.filter((d) => !fixedKinds.has(d.kind)).forEach((d, j) => {
    const v = values[j]
    if (v === null || v === undefined) return
    if (d.kind === 'source') out[d.id] = Sources[v] ?? 'close'
    else if (d.kind === 'bool') out[d.id] = v !== 0
    else if (d.kind === 'color') out[d.id] = cssColor(v) ?? 'rgba(0,0,0,0)'
    else if (d.kind === 'enum' || d.kind === 'string' || d.kind === 'timeframe') {
      if (d.options) out[d.id] = d.options[v]?.value ?? d.def
      else if (d.kind === 'timeframe') out[d.id] = timeframes[v] ?? d.def
    } else out[d.id] = v
  })
  return out
}

/** A runner for a case, in the environment the generator had. */
export function runnerFor(c: Case, script: Script): { run: (bars: Bar[], closed?: boolean) => ReturnType<Runner['update']>; inside: Inside } {
  const inside = createRunner(script) as Inside
  const e = c.env!
  const envOf = inside.envOf.bind(inside)
  const zone = e.loc ? (namedZone(e.loc) ?? Zone.utc) : Zone.utc
  const dayOf = e.days ? (t: number) => Math.trunc(t / 86_400_000) : null
  const given = new Map((e.sec ?? []).map((q) => [q.sym + '\n' + q.tf, q.bars]))
  const made = new Map<string, Series>()
  const security = e.sec
    ? (sym: string, tf: string) => {
        // the Go engine takes the exchange off first
        const key = sym.slice(sym.indexOf(':') + 1) + '\n' + tf
        const id = given.get(key) ?? 'error'
        if (id === 'pending') return null
        let s = made.get(key)
        if (!s) {
          const bars = id === 'error' ? [] : barsOf(id)
          s = new Series()
          s.resize(bars.length)
          bars.forEach((b, i) => s!.set(i, b.t, b.o, b.h, b.l, b.c, b.v))
          made.set(key, s)
        }
        return s
      }
    : null
  inside.envOf = (r) => ({
    ...envOf(r), tick: e.tick ?? 0, bg: e.bg || e.fg ? (e.bg ?? 0) : 0x131722ff, fg: e.bg || e.fg ? (e.fg ?? 0) : 0xffffffff, intervalMs: e.ms, period: e.period,
    zone, dayOf, tradeFrom: e.from ?? 0, tradeTo: Infinity, security,
  })
  const env: RunEnv = {
    symbol: e.ticker ?? '', interval: '1h', mintick: 0.01, timezone: 'UTC', type: 'crypto', currency: '', lastClosed: e.closed === true,
    inputs: inputsOf(script, c.in ?? []),
  }
  return { run: (bars, closed) => inside.update(bars, closed === undefined ? env : { ...env, lastClosed: closed }), inside }
}

// ---------------------------------------------------------------- comparing

export type Diff = string

const parse = (t: string) => (t === '~' ? NaN : t === '+' ? Infinity : t === '-' ? -Infinity : Number(t))

/** v*n written out. */
function unpack(s: string): number[] {
  const out: number[] = []
  if (s === '') return out
  for (const t of s.split(' ')) {
    const star = t.indexOf('*')
    if (star < 0) out.push(parse(t))
    else for (let k = Number(t.slice(star + 1)); k > 0; k--) out.push(parse(t.slice(0, star)))
  }
  return out
}

export function near(a: number, b: number): boolean {
  if (a === b || (a !== a && b !== b)) return true
  return Math.abs(a - b) <= 1e-9 * Math.max(1e-3, Math.abs(a), Math.abs(b))
}

class Checker {
  diffs: Diff[] = []
  compared = 0
  constructor(readonly n: number, readonly step: number) {}

  say(where: string, got: unknown, want: unknown) {
    if (this.diffs.length < 12) this.diffs.push(`${where}: ${JSON.stringify(got)} for ${JSON.stringify(want)}`)
  }

  text(where: string, got: string, want: string) {
    this.compared++
    if (got !== want) this.say(where, got, want)
  }

  nums(where: string, got: number[], want: string) {
    const w = unpack(want)
    if (got.length !== w.length) return this.say(where + ' length', got.length, w.length)
    for (let i = 0; i < w.length; i++) {
      this.compared++
      if (!near(got[i], w[i])) return this.say(`${where}[${i}]`, String(got[i]), String(w[i]))
    }
  }

  series(where: string, got: ArrayLike<number>, want: string, n = this.n) {
    const w = unpack(want)
    let k = 0
    for (let i = 0; i < n; i++) {
      if (this.step > 1 && i % this.step !== 0 && i < n - 10) continue
      this.compared++
      if (!near(got[i], w[k])) return this.say(`${where} at bar ${i}`, String(got[i]), String(w[k]))
      k++
    }
    if (k !== w.length) this.say(where + ' length', k, w.length)
  }

  rows(where: string, got: ArrayLike<number>[], want: string[] | undefined) {
    if (got.length !== (want?.length ?? 0)) return this.say(where + ' count', got.length, want?.length ?? 0)
    want?.forEach((w, j) => this.series(`${where} ${j}`, got[j], w))
  }

  /** The newest of a list, with how many there are. */
  tail<T>(where: string, got: T[], want: [number, any[]] | undefined, each: (at: string, g: T, w: any) => void) {
    const total = want?.[0] ?? 0
    if (got.length !== total) return this.say(where + ' count', got.length, total)
    const list = want?.[1] ?? []
    const from = got.length - list.length
    list.forEach((w, i) => each(`${where} ${from + i}`, got[from + i], w))
  }
}

const bit = (b: boolean) => (b ? 1 : 0)
const last = <T,>(v: T[]) => v.slice(-120)

/** What a run of the port's differs in from the Go engine's. */
export function compareRun(m: Machine, w: Record<string, any>, step: number): { diffs: Diff[]; compared: number } {
  const c = new Checker(m.n, step)
  const { s } = m
  if (w.e || m.err) {
    if (!w.e) c.say('error', m.err!.message, null)
    else if (!m.err) c.say('error', null, w.e)
    else {
      if (w.e[0] !== m.err.bar) c.say('error bar', m.err.bar, w.e[0])
      // worded otherwise in places
      const about = (s: string) => s.split(' ')[0].replace(/'s$/, '')
      c.text('error message', about(m.err.message), about(w.e[1]))
    }
    return c
  }
  c.rows('plot', m.plots, w.p)
  c.rows('plot color', m.plotColors, w.pc)
  if (w.po) c.nums('plot offset', m.plotOffset, w.po.join(' '))
  if (w.pw) c.nums('plot width', m.plotWidth, w.pw)
  s.plots.forEach((p, j) => {
    if (p.style !== StyleCandles && p.style !== StyleBars) return
    const k = m.candles[j]!
    c.rows(`candles ${j}`, [k.open, k.high, k.low, k.wick, k.border], w.k?.[j])
  })
  if (w.h) {
    c.nums('hline price', m.hlinePrice, w.h[0])
    c.nums('hline color', m.hlineColor, w.h[1])
  }
  s.fills.forEach((f, j) =>
    c.rows(`fill ${j}`, f.gradient ? [m.fillTop[j], m.fillBottom[j], m.fillTopColor[j], m.fillBottomColor[j]] : [m.fillColors[j]], w.f?.[j]),
  )
  c.rows('background', m.bgColors, w.bg)
  if (w.bo) c.nums('background offset', m.bgOff, w.bo.join(' '))
  c.rows('bar color', m.barColors, w.bc)
  if (w.bq) c.nums('bar color offset', m.barColorOff, w.bq.join(' '))
  c.rows('shape', m.shapeVals, w.sv)
  c.rows('shape color', m.shapeCols, w.sc)
  c.rows('shape text color', m.shapeTextCols, w.sx)
  if (w.so) c.nums('shape offset', m.shapeOff, w.so.join(' '))
  c.rows('alert', m.alertVals, w.av)
  const map = (v: Map<string, number>) => JSON.stringify([...v].sort())
  const obj = (v: Record<string, number> | undefined) => JSON.stringify(Object.entries(v ?? {}).sort())
  c.text('display', map(m.display), obj(w.d))
  c.text('show_last', map(m.showLast), obj(w.sl))
  c.text('alert calls', JSON.stringify(last(m.alertCalls).map((a) => [a.bar, a.message, bit(a.closeOnly)])), JSON.stringify(w.ac ?? []))
  c.text('log', JSON.stringify(last(m.logs).map((a) => [a.bar, a.level, a.message])), JSON.stringify(w.lg ?? []))

  const noBar = -2147483648
  const ok = (...v: number[]) => v.every((x) => Number.isFinite(x) && x !== noBar)
  const { obj: o } = m
  // The Go engine draws the four slanted label styles as up and down ones.
  const label = (style: number) => (style === 17 || style === 18 ? 7 : style === 19 || style === 20 ? 8 : style)
  c.tail('label', o.labels.list().filter((l) => l.x !== noBar && (l.yloc !== 4 || l.y === l.y)), w.L, (at, g, e) => {
    c.text(at + ' text', g.text, e[0])
    c.nums(at, [g.x, g.y, g.yloc, label(g.style), g.color, g.textColor, g.size, bit(g.overlay)], e[1])
  })
  type Seg = { x1: number; y1: number; x2: number; y2: number; extend: number; color: number; style: number; width: number; overlay: boolean }
  const seg = (l: Seg) => [l.x1, l.y1, l.x2, l.y2, l.extend, l.color, l.style, l.width, bit(l.overlay)]
  c.tail('line', o.lines.list().filter((l) => ok(l.x1, l.x2, l.y1, l.y2)), w.S, (at, g, e) => c.nums(at, seg(g), e))
  c.tail('box', o.boxes.list().filter((b) => b.left !== noBar && b.right !== noBar && b.top === b.top && b.bottom === b.bottom), w.B, (at, g, e) => {
    c.text(at + ' text', g.text, e[0])
    c.nums(at, [g.left, g.top, g.right, g.bottom, g.border, g.bg, g.borderWidth, g.borderStyle, g.extend, g.textColor, g.textSize, g.halign, g.valign, bit(g.overlay)], e[1])
  })
  const fills = o.fills.order.map((id) => o.liveFill(id)).filter((f) => f !== undefined)
  c.tail('line fill', fills, w.F, (at, g, e) => {
    c.nums(at + ' first', seg(o.lines.get(g.first)!), e[0])
    c.nums(at + ' second', seg(o.lines.get(g.second)!), e[1])
    c.nums(at + ' color', [g.color], e[2])
  })
  const paths = o.polylines.list()
    .map((p) => ({ p, pts: p.points.map((q) => [m.pointBar(q, p.xloc), q.price]).filter((q) => ok(...q)) }))
    .filter((p) => p.pts.length >= 2)
  c.tail('polyline', paths, w.P, (at, { p, pts }, e) => {
    c.nums(at + ' points', pts.flat(), e[0])
    c.nums(at, [bit(p.curved), bit(p.closed), p.lineColor, p.fillColor, p.lineStyle, p.lineWidth, bit(p.overlay)], e[1])
  })
  const tables = o.tables.list()
  if (tables.length !== (w.T?.length ?? 0)) c.say('table count', tables.length, w.T?.length ?? 0)
  else {
    tables.forEach((t, j) => {
      const [head, merges, cells] = w.T[j]
      c.nums(`table ${j}`, [t.position, t.cols, t.rows, t.bg, t.frame, t.border, t.frameWidth, t.borderWidth, bit(t.overlay)], head)
      c.nums(`table ${j} merges`, t.merges.flatMap((g) => [g.col0, g.row0, g.col1, g.row1]), merges)
      const set = t.cells.map((x, i) => ({ x, i })).filter((q) => q.x.set).slice(-200)
      if (set.length !== cells.length) return c.say(`table ${j} cells`, set.length, cells.length)
      set.forEach(({ x, i }, k) => {
        c.text(`table ${j} cell ${i}`, `${i} ${x.text}`, `${cells[k][0]} ${cells[k][1]}`)
        c.nums(`table ${j} cell ${i}`, [x.width, x.height, x.textColor, x.bg, x.halign, x.valign, x.textSize], cells[k][2])
      })
    })
  }
  if (w.st) compareStrategy(c, m, w.st)
  else if (m.strategy) c.say('strategy', 'one', null)
  return c
}

function compareStrategy(c: Checker, m: Machine, w: any) {
  const r = m.strategy
  const st = m.strat
  if (!r || !st) return c.say('strategy', null, 'one')
  c.nums('strategy', [
    r.initialCapital, r.equity, r.cash, r.netProfit, r.netProfitPct, r.grossProfit, r.grossLoss, r.totalTrades, r.winningTrades, r.losingTrades, r.winRate,
    r.profitFactor, r.maxDrawdown, r.maxDrawdownPct, r.sharpe, r.avgTrade, r.avgWin, r.avgLoss, r.posSide, r.posSize, r.posAvgPrice, r.posEntryBar,
  ], w.n)
  c.text('position id', r.posEntryId, w.id)
  if (st.trades.length !== w.t.length) c.say('trades', st.trades.length, w.t.length)
  st.trades.forEach((t, i) => {
    const e = w.t[i]
    if (!e) return
    c.text(`trade ${i}`, `${t.entryId}|${t.exitId}`, `${e[0]}|${e[1]}`)
    c.nums(`trade ${i}`, [t.side, t.qty, t.entryBar, t.exitBar, t.entryTime, t.exitTime, t.entry, t.exit, t.fee, t.pnl, t.returnPct, t.cumEquity], e[2])
  })
  if (st.signals.length !== w.s.length) c.say('fills', st.signals.length, w.s.length)
  st.signals.forEach((t, i) => {
    const e = w.s[i]
    if (!e) return
    c.text(`fill ${i}`, `${bit(t.entry)}|${t.id}|${t.comment}`, `${bit(e[0] === 'entry')}|${e[1]}|${e[2]}`)
    c.nums(`fill ${i}`, [t.bar, t.side, t.price, t.qty], e[3])
  })
  const curve = st.equityCurve.subarray(w.f, m.n)
  c.series('equity', curve, w.q, curve.length)
}

/** What a compiled script differs in from the Go engine's. */
export function compareDecl(s: Program, w: Record<string, any>): Diff[] {
  const c = new Checker(0, 1)
  c.text('title', s.title, w.t)
  c.text('short title', s.short, w.sh ?? '')
  c.nums('declared', [s.version, bit(s.overlay), s.precision], `${w.v} ${w.ov ? 1 : 0} ${w.pr ?? -1}`)
  c.text('format', s.format, w.fm ?? 'inherit')
  c.nums('limits', [s.maxLabels, s.maxLines, s.maxBoxes, s.maxPolylines], (w.mx ?? [50, 50, 50, 50]).join(' '))
  // The Go engine has inputs that cannot be set apart from the others.
  const inputs = s.inputs.filter((v) => !fixedKinds.has(v.kind))
  const wi = (w.in ?? []) as any[]
  if (inputs.length !== wi.length) c.say('inputs', inputs.map((v) => v.title), wi.map((v) => v[1]))
  else {
    inputs.forEach((v, j) => {
      const [kind, title, num, options, numOptions, fixed, tooltip, group, inline] = wi[j]
      const at = `input ${j}`
      c.text(at + ' kind', v.kind === 'enum' || (v.kind === 'timeframe' && kind === 'string') ? 'string' : v.kind, kind)
      // Unnamed ones are numbered among those that can be set there.
      if (!/^Input \d+$/.test(v.title)) c.text(at + ' title', v.title, title)
      const opts = v.fields ? v.fields.map((f) => f.label) : v.options
      const def = v.fields ? v.fields.findIndex((f) => f.value === v.def) : v.text !== null ? Math.max(v.options?.indexOf(v.text) ?? 0, 0) : v.def
      if (kind === 'timeframe' && !opts) {
        c.text(at + ' default', v.text!, options[unpack(num)[0]])
        return
      }
      c.nums(at, [def, v.min, v.max, v.step], num)
      if (opts || (options && !fixed)) c.text(at + ' options', JSON.stringify(opts), JSON.stringify(options))
      if (fixed) c.text(at + ' default', v.text ?? '', fixed)
      c.nums(at + ' options', v.numOptions ?? [], numOptions)
      c.text(at + ' texts', [v.tooltip, v.group, v.inline].join('|'), [tooltip, group, inline].join('|'))
    })
  }
  const list = (what: string, got: [string, number[]][], want: any[] | undefined) => {
    if (got.length !== (want?.length ?? 0)) return c.say(what, got.length, want?.length ?? 0)
    want?.forEach((e, j) => {
      c.text(`${what} ${j}`, got[j][0], e.slice(0, -1).join('|'))
      c.nums(`${what} ${j}`, got[j][1], e.at(-1))
    })
  }
  const color = (p: { dynamic: boolean; color: number }) => (p.dynamic || p.color !== p.color ? 0 : p.color)
  list('plot', s.plots.map((p) => [p.title, [color(p), bit(p.dynamic), p.style === StyleStepDiamond ? StyleStep : p.style, p.width, p.histbase, bit(p.hidden), bit(p.overlay)]]), w.p)
  list('hline', s.hlines.map((p) => [p.title, [p.style, p.width]]), w.h)
  list('fill', s.fills.map((p) => [p.title, [p.a, p.b, bit(p.levels), bit(p.gradient), bit(p.hidden)]]), w.f)
  list('background', s.bgs.map((p) => [p.title, [bit(p.overlay)]]), w.bg)
  list('shape', s.shapes.map((p) => [`${p.title}|${p.char}|${p.text}`, [p.style, p.location, p.size, p.textColor === p.textColor ? p.textColor : 0, bit(p.arrow), bit(p.overlay)]]), w.s)
  list('alert', s.alerts.map((p) => [p.title, []]), w.a?.map((a: string[]) => [a[0], '']))
  s.alerts.forEach((a, j) => w.a?.[j] && c.text(`alert ${j}`, a.message, w.a[j][1]))
  if (w.st) {
    const q = s.strategy
    if (!q) c.say('strategy', null, 'one')
    else {
      c.text('strategy', `${q.qtyType}|${q.commissionType}`, `${w.st[0]}|${w.st[1]}`)
      c.nums('strategy', [q.initialCapital, q.qtyValue, q.commissionValue, q.slippage, q.pyramiding, bit(q.processOnClose)], w.st[2])
    }
  } else if (s.strategy) c.say('strategy', 'one', null)
  return c.diffs
}
