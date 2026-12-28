// Pine Script engine, a TypeScript port of OpenBar's work/pine.
// MIT License, Copyright (c) 2026 margbug01. See LICENSE-OpenBar.

// The machine a script runs on, and what its compiled code is made of.
//
// A script runs once on every bar, from the oldest on: each variable, and
// each call of a ta function, keeps its values by bar, so that running the
// newest bar again, as it changes, gives what running every bar would.

import type { CompileError, Span } from './err'
import { RunError } from './err'
import { nan, round, show, toInt } from './num'
import type { StrategyConfig, StrategyResult, StrategyState } from './strategy'
import { startOfDay, Zone, dayMs } from './zone'
import type { Expr } from './ast'
import type { SecCall, SecRun } from './security'
import type { InputKind } from './types'

// ---------------------------------------------------------------- values

// What a compiled expression gives.
export const kFloat = 0 // numbers, bools (1, 0), colors (packed RGBA) and ids
export const kStr = 1
export const kTuple = 2 // [a, b, …] of numbers
export const kVoid = 3 // what plot's siblings that give nothing give
export const kPlot = 4 // a plot, for fill
export const kHline = 5 // a level, for fill
export const kMissing = 6 // an argument not given

export type NumFn = (m: Machine) => number
export type StrFn = (m: Machine) => string
export type TupleFn = (m: Machine) => number[]
export type HistFn = (m: Machine, k: number) => number
export type Act = (m: Machine) => void

/** What a number refers to, as far as the compiler follows it: an array, of
 *  elements of type elem, or an object of kind obj, a drawing, a chart.point
 *  or of a type of the script's own. noRef is a plain number. */
export interface Ref {
  /** the id of an array, a map or a matrix */
  readonly arr: boolean
  /** 'map' or 'matrix' for those, '' an array's */
  readonly coll: string
  /** a map's keys' type */
  readonly key: string
  /** as written, as float or line; '' when not followed */
  readonly elem: string
  readonly obj: string
}

export const noRef: Ref = { arr: false, coll: '', key: '', elem: '', obj: '' }

export function objRef(obj: string): Ref {
  return obj === '' ? noRef : { ...noRef, obj }
}

export function arrRef(elem: string): Ref {
  return { ...noRef, arr: true, elem }
}

/** a, with what it does not know taken from b. */
export function orRef(a: Ref, b: Ref): Ref {
  if (a === b || b === noRef) return a
  if (a === noRef) return b
  return { arr: a.arr || b.arr, coll: a.coll || b.coll, key: a.key || b.key, elem: a.elem || b.elem, obj: a.obj || b.obj }
}

export function sameRef(a: Ref, b: Ref): boolean {
  return a.arr === b.arr && a.coll === b.coll && a.key === b.key && a.elem === b.elem && a.obj === b.obj
}

/** What an element of the array r refers to. */
export function elemRef(r: Ref): Ref {
  switch (r.elem) {
    case '':
    case 'int':
    case 'float':
    case 'bool':
    case 'color':
    case 'table':
    case 'string':
      return noRef
  }
  return objRef(r.elem)
}

/** A compiled expression. */
export class Cx {
  k: number
  f!: NumFn
  s!: StrFn
  tu!: TupleFn
  /** a tuple's size */
  n = 0
  /** what a tuple's numbers refer to, by place */
  refs: Ref[] = []
  /** which of a tuple's numbers are true or false */
  bools: boolean[] = []
  tok: Span | null = null
  /** the value k bars back, for x[k], when it has one of its own */
  hist: HistFn | null = null
  /** local register plus one, for compile-time lookback tracking */
  histSlot = 0
  /** a fixed positive history offset, independent of the current bar */
  past = false
  /** known as it compiles: kv or ks */
  konst = false
  kv = 0
  ks = ''
  /** 'bool' or 'color': what a constant was written as, for input() */
  lit = ''
  /** the same on every bar: built of constants and inputs */
  simple = false
  /** which bar value a series is, for input.source */
  source = ''
  /** input slot of an input.source, -1 for none */
  inputSrc = -1
  /** a plot's or level's index */
  id = 0
  ref: Ref = noRef
  /** true or false, as far as the compiler follows it: text of it says so */
  bool = false
  constructor(k: number) {
    this.k = k
  }
}

/** v, marked as true or false. */
export function boolX(v: Cx): Cx {
  if (v.k === kFloat) v.bool = true
  return v
}

export function clone(v: Cx): Cx {
  return Object.assign(new Cx(v.k), v)
}

export const missing = new Cx(kMissing)

export function numX(f: NumFn): Cx {
  const v = new Cx(kFloat)
  v.f = f
  return v
}

export function konstX(v: number): Cx {
  const c = new Cx(kFloat)
  c.f = () => v
  c.konst = true
  c.kv = v
  c.simple = true
  return c
}

export function textX(s: StrFn, simple = false): Cx {
  const v = new Cx(kStr)
  v.s = s
  v.simple = simple
  return v
}

export function strX(s: string): Cx {
  const c = new Cx(kStr)
  c.s = () => s
  c.konst = true
  c.ks = s
  c.simple = true
  return c
}

export function voidX(f: Act): Cx {
  const v = new Cx(kVoid)
  v.f = (m) => {
    f(m)
    return nan
  }
  return v
}

/** A value holding an object of kind. */
export function objX(kind: string, f: NumFn): Cx {
  const v = numX(f)
  v.ref = objRef(kind)
  return v
}

export function tupleX(n: number, tu: TupleFn): Cx {
  const v = new Cx(kTuple)
  v.n = n
  v.tu = tu
  return v
}

/** na, known as it compiles. */
export const naRef = konstX(nan)

export const given = (a: Cx) => a.k !== kMissing
export const isNaX = (v: Cx) => v.k === kFloat && v.konst && v.kv !== v.kv

/** Stands in for the machine where a constant is folded as it compiles. */
export const noMachine = null as unknown as Machine

// ---------------------------------------------------------------- program

export const seriesBuffer = -2 // directly addressed by window functions and security outputs

export interface SlotLayout {
  /** -1 for dynamic indexing, 0 for a scalar */
  lookback: number
  /** a var starts each bar at its previous value */
  carry: boolean
  /** a varip keeps its value between the ticks of a bar */
  varip: boolean
}

/** Statements, with where each is in the source. */
export interface Block {
  fs: Act[]
  at: number[]
}

export function runBlock(m: Machine, b: Block) {
  const fs = b.fs
  let k = 0
  try {
    for (; k < fs.length; k++) {
      fs[k](m)
      if (m.jump !== 0) return
    }
  } catch (e) {
    throw located(e, b.at[k])
  }
}

/** e with where in the source it happened, when it does not say yet. */
export function located(e: unknown, at: number): unknown {
  if (e instanceof RunError) {
    if (e.start < 0) e.start = at
    return e
  }
  return e
}

export interface Input {
  kind: InputKind
  title: string
  /** its default when it is a number: a source's or an enum field's place, a
   *  packed color, 1 or 0 for a bool */
  def: number
  /** its default when it is text, null for numbers */
  text: string | null
  /** its default, when that is only known as the script runs */
  late: NumFn | null
  min: number
  max: number
  step: number
  options: string[] | null
  numOptions: number[] | null
  /** an enum's choices */
  fields: { value: number; name: string; label: string }[] | null
  tooltip: string
  group: string
  inline: string
}

export const Sources = ['close', 'open', 'high', 'low', 'hl2', 'hlc3', 'ohlc4', 'hlcc4', 'volume']

// Plot styles.
export const StyleLine = 0
export const StyleLineBr = 1
export const StyleStep = 2
export const StyleHistogram = 3
export const StyleColumns = 4
export const StyleCircles = 5
export const StyleCross = 6
export const StyleArea = 7
export const StyleAreaBr = 8
export const StyleStepBr = 9
export const StyleCandles = 10
export const StyleBars = 11
export const StyleStepDiamond = 12

export interface Plot {
  title: string
  /** the color it starts with, when it has one color */
  color: number
  /** its color changes from bar to bar */
  dynamic: boolean
  style: number
  width: number
  histbase: number
  /** display.none: worked out, not drawn */
  hidden: boolean
  /** drawn over the candles, its script in a pane */
  overlay: boolean
}

export const isOhlc = (p: Plot) => p.style === StyleCandles || p.style === StyleBars

export interface Hline {
  title: string
  color: number
  style: number
  width: number
}

export interface Fill {
  title: string
  a: number
  b: number
  /** a and b are hlines */
  levels: boolean
  gradient: boolean
  hidden: boolean
}

export interface Shape {
  title: string
  style: number
  char: string
  location: number
  /** 0 auto, 1 tiny … 5 huge */
  size: number
  text: string
  textColor: number
  arrow: boolean
  overlay: boolean
}

// Shape kinds and locations.
export const ShapeTriangleUp = 0
export const ShapeTriangleDown = 1
export const ShapeCircle = 2
export const ShapeCross = 3
export const ShapeXCross = 4
export const ShapeArrowUp = 5
export const ShapeArrowDown = 6
export const ShapeLabelUp = 7
export const ShapeLabelDown = 8
export const ShapeSquare = 9
export const ShapeDiamond = 10
export const ShapeFlag = 11
export const ShapeChar = 12

export const LocAboveBar = 0
export const LocBelowBar = 1
export const LocTop = 2
export const LocBottom = 3
export const LocAbsolute = 4

export const defaultObjects = 50

/** A compiled script: what it declares, and its code. */
export class Program {
  src: string
  title = ''
  short = ''
  overlay = false
  precision = -1
  format = 'inherit'
  version = 0
  inputs: Input[] = []
  plots: Plot[] = []
  hlines: Hline[] = []
  fills: Fill[] = []
  bgs: { title: string; overlay: boolean }[] = []
  barcolors: { title: string }[] = []
  shapes: Shape[] = []
  alerts: { title: string; message: string }[] = []
  maxLabels = defaultObjects
  maxLines = defaultObjects
  maxBoxes = defaultObjects
  maxPolylines = defaultObjects
  isStrategy = false
  strategy: StrategyConfig | null = null
  warnings: CompileError[] = []

  globalTail = false
  lastHistory = false
  securityLookahead = false
  uniformPlots: boolean[] = []
  plotColors: number[] = []
  declared = false
  run: Block = { fs: [], at: [] }
  slots: SlotLayout[] = []
  nstr = 0
  /** texts that are varip */
  varipStrs: number[] = []
  arrays = false
  /** the var buffers that hold arrays: what they reach lives on to the next bar */
  arrSlots: number[] = []
  arrHistSlots: number[] = []
  objects = false
  points = false
  udts = false
  objSlots: number[] = []
  objHistSlots: number[] = []
  nsec = 0
  /** how much of its code runs on a bar, about */
  cost = 1
  constructor(src: string) {
    this.src = src
  }
}

// ---------------------------------------------------------------- objects

/** The objects of a kind by id, and the ids by age. What the newest bar
 *  changes is noted, to be put back when it runs again. */
export class Kept<T> {
  byID = new Map<number, T>()
  order: number[] = []
  private recording = false
  private readonly before = new Map<number, T | undefined>()
  private oldOrder: number[] | null = null
  private readonly cloneValue: (v: T) => T

  constructor(cloneValue: (v: T) => T) {
    this.cloneValue = cloneValue
  }

  checkpoint(restore: boolean) {
    if (restore) {
      for (const [id, v] of this.before) {
        if (v === undefined) this.byID.delete(id)
        else this.byID.set(id, v)
      }
      if (this.oldOrder) this.order = this.oldOrder
    }
    if (this.before.size > 0) this.before.clear()
    this.oldOrder = null
    this.recording = !restore
  }

  changing(id: number) {
    if (!this.recording || this.before.has(id)) return
    const v = this.byID.get(id)
    this.before.set(id, v)
    if (v !== undefined) this.byID.set(id, this.cloneValue(v))
  }

  private changingOrder() {
    if (this.recording && !this.oldOrder) this.oldOrder = this.order.slice()
  }

  /** Keeps v as id, the oldest going past keep; keep 0 keeps no order, for
   *  points, which go as nothing holds them. */
  add(id: number, v: T, keep: number) {
    this.changing(id)
    this.byID.set(id, v)
    if (keep === 0) return
    this.changingOrder()
    this.order.push(id)
    while (this.order.length > keep) this.remove(this.order.shift()!)
  }

  private remove(id: number) {
    this.changing(id)
    this.byID.delete(id)
  }

  /** The object id holds, undefined for na or one deleted. */
  get(id: number): T | undefined {
    return this.byID.get(id)
  }

  has(id: number): boolean {
    return this.byID.has(id)
  }

  /** The object id holds, to be changed. */
  edit(id: number): T | undefined {
    if (this.recording && this.byID.has(id)) this.changing(id)
    return this.byID.get(id)
  }

  /** Drops an object that has no order. */
  drop(id: number) {
    this.remove(id)
  }

  del(id: number) {
    if (!this.byID.has(id)) return
    this.remove(id)
    this.changingOrder()
    const i = this.order.indexOf(id)
    if (i >= 0) this.order.splice(i, 1)
  }

  /** Drops the ids that gone tells. */
  prune(gone: (id: number) => boolean) {
    this.changingOrder()
    this.order = this.order.filter((id) => {
      if (!gone(id)) return true
      this.remove(id)
      return false
    })
  }

  list(): T[] {
    return this.order.map((id) => this.byID.get(id)!)
  }
}

export interface Label {
  /** the bar, noBar for none */
  x: number
  y: number
  yloc: number
  text: string
  style: number
  color: number
  textColor: number
  size: number
  align: number
  tooltip: string
  overlay: boolean
  /** placed by time: its getters give times */
  time: boolean
}

export interface Segment {
  x1: number
  y1: number
  x2: number
  y2: number
  extend: number
  color: number
  style: number
  width: number
  overlay: boolean
  time: boolean
}

export interface BoxObj {
  left: number
  top: number
  right: number
  bottom: number
  border: number
  bg: number
  borderWidth: number
  borderStyle: number
  extend: number
  text: string
  textColor: number
  textSize: number
  halign: number
  valign: number
  overlay: boolean
  time: boolean
}

export interface FillObj {
  first: number
  second: number
  color: number
}

/** A chart.point: a bar, by its index or its time, and a price. */
export interface Point {
  index: number
  time: number
  price: number
}

export interface PolylineObj {
  points: Point[]
  curved: boolean
  closed: boolean
  lineColor: number
  fillColor: number
  lineStyle: number
  lineWidth: number
  overlay: boolean
  xloc: number
}

export interface TableCell {
  set: boolean
  text: string
  tooltip: string
  width: number
  height: number
  textColor: number
  bg: number
  halign: number
  valign: number
  textSize: number
}

export interface TableMerge {
  col0: number
  row0: number
  col1: number
  row1: number
}

export interface TableObj {
  position: number
  cols: number
  rows: number
  bg: number
  frame: number
  border: number
  frameWidth: number
  borderWidth: number
  /** row by row */
  cells: TableCell[]
  merges: TableMerge[]
  overlay: boolean
}

/** A field of a type of the script's own: what its values are, where an
 *  object keeps it, and what it holds when new is not given it. */
export interface UdtField {
  name: string
  ref: Ref
  bool: boolean
  str: boolean
  /** its place among the numbers, or the texts */
  at: number
  def: Cx
}

export interface Udt {
  name: string
  fields: UdtField[]
  nums: number
  strs: number
  /** its type statement has compiled: new can give its fields' defaults */
  defined: boolean
}

/** An object of a type of the script's own: its fields' values. */
export interface Inst {
  t: Udt
  nums: number[]
  strs: string[]
}

export const cloneInst = (o: Inst): Inst => ({ t: o.t, nums: o.nums.slice(), strs: o.strs.slice() })
const shallow = <T extends object>(v: T): T => ({ ...v })

export class Objects {
  next = 0
  labels = new Kept<Label>(shallow)
  lines = new Kept<Segment>(shallow)
  boxes = new Kept<BoxObj>(shallow)
  fills = new Kept<FillObj>(shallow)
  polylines = new Kept<PolylineObj>(shallow)
  tables = new Kept<TableObj>((t) => ({ ...t, cells: t.cells.map(shallow), merges: t.merges.slice() }))
  points = new Kept<Point>((p) => p)
  udts = new Kept<Inst>(cloneInst)

  checkpoint(restore: boolean) {
    this.labels.checkpoint(restore)
    this.lines.checkpoint(restore)
    this.boxes.checkpoint(restore)
    this.fills.checkpoint(restore)
    this.polylines.checkpoint(restore)
    this.tables.checkpoint(restore)
    this.points.checkpoint(restore)
    this.udts.checkpoint(restore)
  }

  /** The fill id holds when both its lines are there. */
  liveFill(id: number): FillObj | undefined {
    const f = this.fills.get(id)
    return f !== undefined && this.lines.has(f.first) && this.lines.has(f.second) ? f : undefined
  }
}

// ---------------------------------------------------------------- arrays

interface ArrayPrior {
  id: number
  values: number[]
  /** what is to be put back: its length, one element, or all of them */
  length: number
  index: number
  old: number
  backup: number[] | null
  refs: boolean
}

/** A machine's arrays by id. A variable holding an array holds its id; ids are
 *  never used again, so an id kept from a bar whose arrays are gone finds
 *  nothing. An array lives while a var reaches it (see sweep). */
export class Arrays {
  byID = new Map<number, number[]>()
  /** those of chart.points or objects of the script's own types, which live
   *  while they do */
  refs = new Set<number>()
  next = 0
  recording = false
  private cutoff = 0
  private before: ArrayPrior[] = []

  checkpoint(restore: boolean) {
    if (restore) {
      for (let id = this.cutoff + 1; id <= this.next; id++) {
        this.byID.delete(id)
        this.refs.delete(id)
      }
      for (let i = this.before.length - 1; i >= 0; i--) {
        const p = this.before[i]
        const v = p.values
        if (p.backup) {
          v.length = 0
          for (const x of p.backup) v.push(x)
        } else {
          if (v.length > p.length) v.length = p.length
          if (p.index >= 0) v[p.index] = p.old
        }
        this.byID.set(p.id, v)
        if (p.refs) this.refs.add(p.id)
      }
      this.next = this.cutoff
    }
    if (this.before.length > 0) this.before = []
    this.cutoff = this.next
    this.recording = !restore
  }

  /** Notes array id before the newest bar changes it: its element at index,
   *  its length for -1, or all of it. */
  changing(id: number, index: number, bulk: boolean) {
    if (!this.recording || id > this.cutoff) return
    const values = this.byID.get(id)!
    this.before.push({
      id,
      values,
      length: values.length,
      index,
      old: index >= 0 ? values[index] : 0,
      backup: bulk ? values.slice() : null,
      refs: this.refs.has(id),
    })
  }
}

/** Pine's limit on an array's size. */
export const maxArray = 100_000

// ---------------------------------------------------------------- the machine

/** What a script knows of the chart it runs on. */
export interface Env {
  /** chart.bg_color and chart.fg_color, packed */
  bg: number
  fg: number
  /** syminfo.mintick */
  tick: number
  /** syminfo.tickerid */
  ticker: string
  /** syminfo.ticker */
  name: string
  prefix: string
  type: string
  currency: string
  description: string
  intervalMs: number
  /** timeframe.period: '1', '60', '240', 'D', 'W' */
  period: string
  zone: Zone
  /** which trading day the bar opening at t is in */
  dayOf: ((t: number) => number) | null
  /** whether the newest bar is complete */
  lastClosed: boolean
  /** the bar a strategy starts trading on, and the one after its last */
  tradeFrom: number
  tradeTo: number
  /** the bars of sym at tf, as Pine writes it, when the chart's cannot give
   *  them; null while they load */
  security: ((sym: string, tf: string) => Series | null) | null
}

/** Bars by column. */
export class Series {
  n = 0
  T: Float64Array
  O: Float64Array
  H: Float64Array
  L: Float64Array
  C: Float64Array
  V: Float64Array

  constructor(size = 0) {
    this.T = new Float64Array(size)
    this.O = new Float64Array(size)
    this.H = new Float64Array(size)
    this.L = new Float64Array(size)
    this.C = new Float64Array(size)
    this.V = new Float64Array(size)
  }

  /** Makes room for n bars, keeping those there. */
  resize(n: number) {
    if (n > this.T.length) {
      const size = this.n === 0 ? n + 16 : n + (n >> 2) + 64
      this.T = grown(this.T, size)
      this.O = grown(this.O, size)
      this.H = grown(this.H, size)
      this.L = grown(this.L, size)
      this.C = grown(this.C, size)
      this.V = grown(this.V, size)
    }
    this.n = n
  }

  set(i: number, t: number, o: number, h: number, l: number, c: number, v: number) {
    this.T[i] = t
    this.O[i] = o
    this.H[i] = h
    this.L[i] = l
    this.C[i] = c
    this.V[i] = v
  }

  copyBar(i: number, from: Series, j: number) {
    this.set(i, from.T[j], from.O[j], from.H[j], from.L[j], from.C[j], from.V[j])
  }

  same(i: number, o: Series, j: number): boolean {
    return (
      this.T[i] === o.T[j] &&
      Object.is(this.O[i], o.O[j]) &&
      Object.is(this.H[i], o.H[j]) &&
      Object.is(this.L[i], o.L[j]) &&
      Object.is(this.C[i], o.C[j]) &&
      Object.is(this.V[i], o.V[j])
    )
  }
}

export function grown(b: Float64Array, size: number): Float64Array {
  const g = new Float64Array(size)
  g.set(b.length > size ? b.subarray(0, size) : b)
  return g
}

/** The time a run may take, shared by a script and its request.security ones.
 *  Work is counted, and the clock read once in a while. */
export class Budget {
  private fuel = 0
  private deadline = 0
  private limit = 0
  private live = 0
  private saved = 0

  start(ms: number) {
    this.limit = ms
    this.deadline = performance.now() + ms
    this.fuel = 100_000
  }

  spend(n: number) {
    if ((this.fuel -= n) < 0) this.check()
  }

  private check() {
    if (performance.now() > this.deadline) {
      const e = new RunError(`The script ran for more than ${this.limit / 1000} seconds, so it was stopped`)
      this.expired = true
      throw e
    }
    this.fuel = 100_000
  }

  /** the last run was stopped for its time */
  expired = false

  /** Notes n more things kept in memory. */
  keep(n: number) {
    this.live += n
    if (this.live > maxLive) {
      this.expired = true
      throw new RunError(`The script keeps more than ${maxLive} values in arrays, objects and texts, so it was stopped`)
    }
  }

  reset() {
    this.live = 0
    this.expired = false
  }

  free(n: number) {
    this.live -= n
  }

  /** Notes what is kept as the newest bar begins, for when it runs again. */
  save() {
    this.saved = this.live
  }

  restore() {
    this.live = this.saved
    this.expired = false
  }
}

const maxLive = 20_000_000

/** Characters a text may have. */
export const maxTextLength = 4_000_000

const loopLimit = 200_000

export interface LogEntry {
  bar: number
  level: 'info' | 'warning' | 'error'
  message: string
}

/** The newest log entries a run keeps. */
export const maxLogs = 500

export interface CandleRows {
  open: Float64Array
  high: Float64Array
  low: Float64Array
  wick: Float64Array
  border: Float64Array
}

export const jumpBreak = 1
export const jumpContinue = 2

/** The bar of an x that is na. */
export const noBar = -2147483648
export const xlocIndex = 0
export const xlocTime = 1

const none = new Float64Array(0)

/** Runs a script on bars and holds what it worked out. */
export class Machine {
  // By plot, then bar; NaN for none.
  plots: Float64Array[] = []
  plotColors: Float64Array[] = []
  plotOffset: number[] = []
  plotWidth: number[] = []
  candles: (CandleRows | null)[] = []
  hlinePrice: number[] = []
  hlineColor: number[] = []
  fillColors: Float64Array[] = []
  fillTop: Float64Array[] = []
  fillBottom: Float64Array[] = []
  fillTopColor: Float64Array[] = []
  fillBottomColor: Float64Array[] = []
  bgColors: Float64Array[] = []
  bgOff: number[] = []
  barColors: Float64Array[] = []
  barColorOff: number[] = []
  shapeVals: Float64Array[] = []
  shapeCols: Float64Array[] = []
  shapeTextCols: Float64Array[] = []
  shapeOff: number[] = []
  alertVals: Float64Array[] = []
  /** where this run shows the items whose display leaves something out, by
   *  key ('plot:0', 'hline:1') */
  display = new Map<string, number>()
  /** the newest bars the items given show_last are drawn on, by key */
  showLast = new Map<string, number>()
  alertCalls: { bar: number; message: string; closeOnly: boolean }[] = []
  logs: LogEntry[] = []
  strategy: StrategyResult | null = null
  err: RunError | null = null

  readonly s: Program
  /** the script's, for request.security's expression */
  readonly parent: Machine | null
  readonly root: Machine
  readonly budget: Budget
  bars: Series
  T = none
  O = none
  H = none
  L = none
  C = none
  V = none
  env!: Env
  inputs: number[] = []
  /** the texts of text inputs, by input */
  inputTexts: string[] = []
  i = 0
  n = 0
  /** the first bar this run worked out */
  from = 0
  generation = 0
  regs: Float64Array
  buf: Float64Array[]
  masks: Int32Array
  str: string[]
  jump = 0
  strat: StrategyState | null = null
  arrs = new Arrays()
  obj = new Objects()
  secs = new Map<number, SecRun>()

  // The texts the arrays hold, each held as its place here: one text, one
  // number, so that comparing the numbers compares the texts.
  private readonly texts: string[] = []
  private readonly textIDs = new Map<string, number>()

  private readonly histories: number[] = []
  private readonly carried: number[] = []
  private readonly series: number[] = []
  private readonly varips: number[] = []
  private writable: Float64Array[] = []
  private savedStrings: string[] = []
  private savedLogs: LogEntry[] = []
  private savedStrat: StrategyState | null = null
  private savedAt = -1
  private savedTexts = 0
  private savedObjectID = 0
  private lastTime = 0
  /** whether the last run left the newest bar forming, and its varip values */
  private forming = false
  usedDay = false
  readonly tradingDays = new Map<number, number>()
  projectedTime = false
  /** a time.now or the like was read */
  private marks = 0
  private nextSweep = 0
  private readonly markedArrs = new Map<number, number>()
  private readonly markedObjs = new Map<number, number>()

  constructor(s: Program, parent: Machine | null) {
    this.s = s
    this.parent = parent
    this.root = parent ? parent.root : this
    this.budget = parent ? parent.budget : new Budget()
    this.bars = new Series()
    const k = s.slots.length
    this.regs = new Float64Array(k)
    this.masks = new Int32Array(k)
    this.buf = new Array<Float64Array>(k).fill(none)
    this.str = new Array<string>(s.nstr).fill('')
    for (let j = 0; j < k; j++) {
      const slot = s.slots[j]
      if (slot.lookback === seriesBuffer) this.series.push(j)
      else if (slot.lookback !== 0) this.histories.push(j)
      if (slot.carry) this.carried.push(j)
      if (slot.varip && !parent) this.varips.push(j)
    }
  }

  fail(msg: string): never {
    throw new RunError(msg)
  }

  /** s, unless it is longer than a text may be. */
  fit(s: string): string {
    if (s.length > maxTextLength) this.fail(`A text is longer than ${maxTextLength} characters`)
    return s
  }

  /** Counts a loop's n-th turn. */
  loop(n: number, cost: number) {
    if (n >= loopLimit) this.fail(`The loop ran ${loopLimit} times without ending, so it was stopped`)
    this.budget.spend(cost)
  }

  history(slot: number, k: number): number {
    if (k === 0) return this.regs[slot]
    return this.buf[slot][(this.i - k) & this.masks[slot]]
  }

  tick(): number {
    return this.env.tick > 0 ? this.env.tick : 0.01
  }

  dayOf(t: number): number {
    const root = this.root
    root.usedDay = true
    if (this.env.dayOf !== null) {
      const day = this.env.dayOf(t)
      root.tradingDays.set(t, day)
      return day
    }
    if (this.env.zone === Zone.utc) return Math.floor(t / dayMs) * dayMs
    return startOfDay(t, this.env.zone)
  }

  // ---- texts

  intern(s: string): number {
    let id = this.textIDs.get(s)
    if (id === undefined) {
      this.budget.keep(1 + s.length / 8)
      id = this.texts.length
      this.textIDs.set(s, id)
      this.texts.push(s)
    }
    return id
  }

  /** Forgets the texts from the n-th on: none that is left holds them. */
  private forget(n: number) {
    while (this.texts.length > n) this.textIDs.delete(this.texts.pop()!)
  }

  /** The text a container holds as id; na, ''. */
  text(id: number): string {
    return this.texts[id] ?? ''
  }

  // ---- arrays

  newArray(v: number[], refs: boolean): number {
    if (v.length > maxArray) this.fail(`An array holds ${maxArray} elements at most`)
    this.budget.spend(v.length)
    this.budget.keep(v.length + 4)
    const id = ++this.arrs.next
    this.arrs.byID.set(id, v)
    if (refs) this.arrs.refs.add(id)
    return id
  }

  array(id: number): number[] {
    const v = this.arrs.byID.get(id)
    if (v === undefined) this.fail('The array is na')
    return v
  }

  /** i of an array of n elements, from the end when negative from v6 on. */
  index(i: number, n: number, upto: number): number {
    let k = toInt(i)
    if (k < 0 && this.s.version >= 6) k += n
    if (i !== i || k < 0 || k >= upto) {
      this.fail(`Array index ${show(i)} is out of range (the array has ${n} elements)`)
    }
    return k
  }

  // ---- objects

  newID(): number {
    return ++this.obj.next
  }

  /** The kind of the object id holds, '' for none. */
  kindOf(id: number): string {
    const o = this.obj
    if (o.labels.has(id)) return 'label'
    if (o.lines.has(id)) return 'line'
    if (o.boxes.has(id)) return 'box'
    if (o.fills.has(id)) return o.liveFill(id) ? 'linefill' : ''
    if (o.polylines.has(id)) return 'polyline'
    if (o.tables.has(id)) return 'table'
    if (o.points.has(id)) return 'chart.point'
    return ''
  }

  /** The bar opening at t, or the one it falls in; past the newest, counted on
   *  in the chart's interval. */
  barOfTime(t: number): number {
    const n = this.n
    if (n === 0 || t !== t) return noBar
    t = Math.trunc(t)
    const last = this.T[n - 1]
    if (t > last && this.env.intervalMs > 0) {
      if (this.i < n - 1 && this.err === null) this.root.projectedTime = true
      return n - 1 + Math.floor((t - last) / this.env.intervalMs)
    }
    let lo = 0
    let hi = n
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (this.T[mid] > t) hi = mid
      else lo = mid + 1
    }
    return Math.max(lo - 1, 0)
  }

  /** When bar i opens; past the newest, counted on. */
  timeOfBar(i: number): number {
    const n = this.n
    if (i === noBar || n === 0) return nan
    if (i < 0) return this.T[0] + i * this.env.intervalMs
    if (i < n) return this.T[i]
    if (this.i < n - 1 && this.err === null) this.root.projectedTime = true
    return this.T[n - 1] + (i - n + 1) * this.env.intervalMs
  }

  /** The bar x names, as a bar index or a time; noBar for na. */
  barAt(x: number, xloc: number): number {
    if (xloc === xlocTime) return this.barOfTime(x)
    return x === x ? toInt(round(x)) : noBar
  }

  /** What a getter gives of bar i: its index, or its time. */
  xOf(i: number, byTime: boolean): number {
    return byTime ? this.timeOfBar(i) : i
  }

  pointBar(p: Point, xloc: number): number {
    if ((xloc === xlocTime && p.time === p.time) || p.index !== p.index) return this.barOfTime(p.time)
    return toInt(round(p.index))
  }

  addPoint(p: Point): number {
    this.budget.keep(8)
    const id = this.newID()
    this.obj.points.add(id, p, 0)
    return id
  }

  addInst(o: Inst): number {
    this.budget.keep(8 + o.nums.length + o.strs.length)
    const id = this.newID()
    this.obj.udts.add(id, o, 0)
    return id
  }

  // ---- what no variable reaches any more

  /** Drops arrays, points and instances that no var reaches, directly or
   *  through an array or a field. Historical bars collect after enough
   *  allocations; the last bar always collects, noting deletions for its next
   *  run. */
  private sweep() {
    const { arrs, obj } = this
    const allocated = arrs.byID.size + obj.points.byID.size + obj.udts.byID.size
    if (allocated === 0 || (this.i < this.n - 1 && allocated < this.nextSweep)) return
    const epoch = ++this.marks
    this.budget.spend(allocated)
    for (const s of this.s.arrSlots) this.markArr(this.regs[s], epoch)
    for (const s of this.s.arrHistSlots) {
      this.markArr(this.regs[s], epoch)
      let back = this.s.slots[s].lookback
      if (back < 0) back = this.i
      back = Math.min(back, this.i)
      this.budget.spend(back)
      for (let k = 1; k <= back; k++) this.markArr(this.history(s, k), epoch)
    }
    for (const s of this.s.objSlots) this.markObj(this.regs[s], epoch)
    for (const s of this.s.objHistSlots) {
      this.markObj(this.regs[s], epoch)
      const lookback = this.s.slots[s].lookback
      const back = lookback < 0 ? this.i : Math.min(lookback, this.i)
      this.budget.spend(back)
      for (let k = 1; k <= back; k++) this.markObj(this.history(s, k), epoch)
    }
    for (const [id, v] of arrs.byID) {
      if (this.markedArrs.get(id) === epoch) continue
      arrs.changing(id, -1, false)
      this.budget.free(v.length + 4)
      this.markedArrs.delete(id)
      arrs.byID.delete(id)
      arrs.refs.delete(id)
    }
    for (const id of obj.points.byID.keys()) {
      if (this.markedObjs.get(id) === epoch) continue
      this.budget.free(8)
      this.markedObjs.delete(id)
      obj.points.drop(id)
    }
    for (const [id, o] of obj.udts.byID) {
      if (this.markedObjs.get(id) === epoch) continue
      this.budget.free(8 + o.nums.length + o.strs.length)
      this.markedObjs.delete(id)
      obj.udts.drop(id)
    }
    const live = arrs.byID.size + obj.points.byID.size + obj.udts.byID.size
    this.nextSweep = live + Math.max(64, live >> 1)
  }

  private markArr(v: number, epoch: number) {
    if (v !== v || this.markedArrs.get(v) === epoch) return
    const a = this.arrs.byID.get(v)
    if (a === undefined) return
    this.markedArrs.set(v, epoch)
    if (this.arrs.refs.has(v)) for (const e of a) this.markObj(e, epoch)
  }

  private markObj(first: number, epoch: number) {
    // A list of what is still to follow, for a chain of objects may be long.
    const todo = [first]
    while (todo.length > 0) {
      const v = todo.pop()!
      if (v !== v || this.markedObjs.get(v) === epoch) continue
      const o = this.obj.udts.get(v)
      if (o === undefined) {
        if (this.obj.points.has(v)) this.markedObjs.set(v, epoch)
        continue
      }
      this.markedObjs.set(v, epoch)
      for (const f of o.t.fields) {
        if (f.ref.arr) {
          const id = o.nums[f.at]
          const a = this.arrs.byID.get(id)
          if (a === undefined || this.markedArrs.get(id) === epoch) continue
          this.markedArrs.set(id, epoch)
          if (this.arrs.refs.has(id)) for (const e of a) todo.push(e)
        } else if (f.ref.obj !== '') {
          todo.push(o.nums[f.at])
        }
      }
    }
  }

  // ---- running

  /** Whether the dates the script read are the same in another calendar. */
  private sameCalendar(env: Env): boolean {
    if (env.dayOf === null || this.env.dayOf === null) return env.dayOf === this.env.dayOf
    for (const [t, day] of this.tradingDays) if (env.dayOf(t) !== day) return false
    return true
  }

  /** Whether another environment gives the bars before the newest the same
   *  values. */
  sameEnv(env: Env): boolean {
    const e = this.env
    return (
      e.bg === env.bg &&
      e.fg === env.fg &&
      e.tradeFrom === env.tradeFrom &&
      e.tradeTo === env.tradeTo &&
      e.ticker === env.ticker &&
      e.type === env.type &&
      e.currency === env.currency &&
      e.description === env.description &&
      e.intervalMs === env.intervalMs &&
      e.period === env.period &&
      e.zone === env.zone &&
      Object.is(e.tick, env.tick) &&
      (!this.usedDay || this.sameCalendar(env))
    )
  }

  /** Works the script out on bars, from bar from on: the bars before it must
   *  be those it ran on last. closed is how many of them the last run had
   *  complete. */
  run(bars: Series, from: number, env: Env, changed: (from: number) => boolean) {
    const s = this.s
    const n = bars.n
    const resized = n !== this.n
    if (from > 0) {
      const redraw = s.lastHistory && (resized || this.env.lastClosed !== env.lastClosed)
      if (from < this.n - 1 || n < this.n || (resized && (s.globalTail || this.projectedTime)) || redraw) from = 0
    }
    if (from === this.n && from > 0) from--
    if (from > 0 && changed(from)) from = 0
    this.secFrom = from
    this.generation++
    // A developing lookahead value can repaint earlier chart bars in its bucket.
    if (from > 0 && s.securityLookahead) {
      for (const r of this.secs.values()) {
        if (r.sub.s.securityLookahead || (r.count > 1 && r.of[r.count - 1] === r.of[r.count - 2])) {
          from = 0
          break
        }
      }
    }
    // Arrays, objects and strategy state change in place: the newest bar runs
    // again from them as they were saved when it began.
    const keepAO = s.arrays || s.objects
    const keeps = keepAO || s.isStrategy
    if (keeps && from > 0) {
      if (from === this.savedAt) {
        if (keepAO) {
          this.arrs.checkpoint(true)
          this.obj.checkpoint(true)
          this.obj.next = this.savedObjectID
        }
        if (s.isStrategy) this.strat = this.savedStrat!.checkpoint()
      } else {
        from = 0
      }
    }
    // A varip keeps what the last tick of the same forming bar left it.
    let kept: number[] | null = null
    let keptStrs: string[] | null = null
    if (from > 0 && this.forming && from === this.n - 1 && from < n && bars.T[from] === this.lastTime) {
      if (this.varips.length > 0) kept = this.varips.map((j) => this.regs[j])
      if (s.varipStrs.length > 0) keptStrs = s.varipStrs.map((j) => this.str[j])
    }
    if (from === 0) {
      this.arrs = new Arrays()
      this.obj = new Objects()
      this.markedArrs.clear()
      this.markedObjs.clear()
      this.nextSweep = 0
      this.savedStrat = null
      this.savedAt = -1
      this.strategy = null
      this.alertCalls = []
      this.logs = []
      if (this.parent === null) this.budget.reset()
      this.forget(0)
      if (this.secFrom === 0) {
        this.usedDay = false
        this.tradingDays.clear()
        this.projectedTime = false
        this.secs.clear()
      }
      this.strat = s.isStrategy ? newStrategy(s.strategy!) : null
      this.str.fill('')
    } else {
      if (this.parent === null) this.budget.restore()
      this.forget(this.savedTexts)
      this.str = this.savedStrings.slice()
      this.logs = this.savedLogs.slice()
      const calls = this.alertCalls
      while (calls.length > 0 && calls[calls.length - 1].bar >= from) calls.pop()
    }
    this.from = from
    this.err = null
    this.bars = bars
    this.T = bars.T
    this.O = bars.O
    this.H = bars.H
    this.L = bars.L
    this.C = bars.C
    this.V = bars.V
    this.env = env
    this.n = n
    if (n > 0) this.lastTime = bars.T[n - 1]
    this.forming = !env.lastClosed
    this.room(n, from)
    this.strat?.room(n)

    const { regs, buf, masks, histories, carried, series } = this
    const writable = this.writable
    try {
      for (let i = from; i < n; i++) {
        this.i = i
        this.budget.spend(s.cost)
        regs.fill(nan)
        if (i > 0) for (const b of carried) regs[b] = buf[b][(i - 1) & masks[b]]
        for (const b of series) buf[b][i] = nan
        for (const o of writable) o[i] = nan
        this.jump = 0
        if (i === n - 1) {
          this.savedStrings = this.str.slice()
          this.savedLogs = this.logs.slice()
          if (keeps) {
            this.savedAt = i
            if (keepAO) {
              this.arrs.checkpoint(false)
              this.obj.checkpoint(false)
              this.savedObjectID = this.obj.next
            }
            if (this.strat !== null) this.savedStrat = this.strat.checkpoint()
          }
          this.savedTexts = this.texts.length
          if (this.parent === null) this.budget.save()
        }
        if (i === from) {
          if (kept) this.varips.forEach((j, k) => (regs[j] = kept[k]))
          if (keptStrs) s.varipStrs.forEach((j, k) => (this.str[j] = keptStrs[k]))
        }
        if (this.strat !== null && i < env.tradeTo) this.strat.beforeBar(this, i)
        runBlock(this, s.run)
        for (const j of histories) buf[j][i & masks[j]] = regs[j]
        if (this.strat !== null) {
          if (i < env.tradeFrom || i >= env.tradeTo) this.strat.idleBar(this, i)
          else this.strat.afterBar(this, i)
        }
        if (s.arrays || s.points || s.udts) this.sweep()
      }
    } catch (e) {
      this.err = asRunError(e)
      if (this.err.bar < 0) this.err.bar = this.i
      return
    }
    if (this.strat !== null) this.strategy = this.strat.finalize(this)
  }

  /** where the last run started again, before a lookahead made it go back */
  secFrom = 0

  /** Makes room for n bars in every buffer and output. */
  private room(n: number, from: number) {
    const s = this.s
    const grow = (b: Float64Array | undefined): Float64Array => {
      if (b !== undefined && b.length >= n) return b
      const g = new Float64Array(b === undefined || b.length === 0 ? n + 16 : n + (n >> 2) + 64)
      if (b !== undefined) g.set(b.subarray(0, Math.min(from, b.length)))
      return g
    }
    for (let j = 0; j < s.slots.length; j++) {
      const k = s.slots[j].lookback
      if (k < 0) {
        this.buf[j] = grow(this.buf[j])
        this.masks[j] = -1
      } else if (k > 0 && n > 0 && this.buf[j].length <= Math.min(k, n - 1)) {
        let size = 1
        while (size <= Math.min(k, n - 1)) size *= 2
        const old = this.buf[j]
        const out = new Float64Array(size)
        for (let i = Math.max(0, from - old.length); i < from; i++) out[i % size] = old[i % old.length]
        this.buf[j] = out
        this.masks[j] = size - 1
      }
    }
    this.writable = []
    const row = (rows: Float64Array[], j: number, constant: boolean, v: number) => {
      const had = rows[j]
      const b = grow(had)
      rows[j] = b
      if (!constant) this.writable.push(b)
      else if (b !== had) b.fill(v)
    }
    s.plots.forEach((p, j) => {
      row(this.plots, j, false, nan)
      row(this.plotColors, j, s.uniformPlots[j], s.plotColors[j])
      if (this.plotWidth[j] === undefined) {
        this.plotWidth[j] = p.width
        this.plotOffset[j] = 0
        this.candles[j] = null
      }
      if (isOhlc(p)) {
        const c = this.candles[j]
        const rows: CandleRows = { open: grow(c?.open), high: grow(c?.high), low: grow(c?.low), wick: grow(c?.wick), border: grow(c?.border) }
        this.candles[j] = rows
        this.writable.push(rows.open, rows.high, rows.low, rows.wick, rows.border)
      }
    })
    s.fills.forEach((f, j) => {
      row(this.fillColors, j, f.gradient, nan)
      row(this.fillTop, j, !f.gradient, nan)
      row(this.fillBottom, j, !f.gradient, nan)
      row(this.fillTopColor, j, !f.gradient, nan)
      row(this.fillBottomColor, j, !f.gradient, nan)
    })
    s.bgs.forEach((_, j) => row(this.bgColors, j, false, nan))
    s.barcolors.forEach((_, j) => row(this.barColors, j, false, nan))
    s.shapes.forEach((_, j) => {
      row(this.shapeVals, j, false, nan)
      row(this.shapeCols, j, false, nan)
      row(this.shapeTextCols, j, false, nan)
    })
    s.alerts.forEach((_, j) => row(this.alertVals, j, false, nan))
  }
}

/** Makes a strategy's state, set by strategy.ts. */
let newStrategy: (c: StrategyConfig) => StrategyState = () => {
  throw new Error('no strategies')
}

export function setNewStrategy(f: (c: StrategyConfig) => StrategyState) {
  newStrategy = f
}

export function asRunError(e: unknown): RunError {
  if (e instanceof RunError) return e
  if (e instanceof RangeError && /call stack|recursion/i.test(e.message)) return new RunError('The script nests too deeply to run')
  if (e instanceof Error && /too much recursion/i.test(e.message)) return new RunError('The script nests too deeply to run')
  return new RunError(`Script error: ${e instanceof Error ? e.message : String(e)}`)
}

// ---------------------------------------------------------------- the compiler's data

export interface Variable {
  k: number
  /** a float buffer's, or a string's */
  slot: number
  simple: boolean
  /** what the number it holds refers to */
  ref: Ref
  tok: Span
  /** the constant a global holds that is never assigned again, as
   *  GREEN = #089981: where it is used it is that constant, so that it can be
   *  an input's default or one of its options */
  konst: Cx | null
  inputSrc: number
  bool: boolean
  /** immutable top-level expression, for request.security */
  init: Expr | null
}

export function variable(k: number, slot: number, tok: Span, more?: Partial<Variable>): Variable {
  return { k, slot, tok, simple: false, ref: noRef, konst: null, inputSrc: -1, bool: false, init: null, ...more }
}

export class Scope {
  readonly parent: Scope | null
  readonly vars = new Map<string, Variable>()
  constructor(parent: Scope | null) {
    this.parent = parent
  }
  find(name: string): Variable | null {
    for (let s: Scope | null = this; s !== null; s = s.parent) {
      const v = s.vars.get(name)
      if (v !== undefined) return v
    }
    return null
  }
}

export type { SecCall }
