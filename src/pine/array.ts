// Pine Script engine, a TypeScript port of OpenBar's work/pine.
// MIT License, Copyright (c) 2026 margbug01. See LICENSE-OpenBar.

import type { CallX, ForInS } from './ast'
import type { Compiler } from './compile'
import {
  Scope, arrRef, elemRef, given, isNaX, jumpBreak, kFloat, kStr, kVoid, konstX, maxArray, numX, noRef, runBlock, textX, variable,
  type Act, type Cx, type Machine, type NumFn, type Ref, Cx as CxClass,
} from './core'
import { bad, type Span } from './err'
import { boolText, clamp, eqNa, nan, numText, round, show, toInt } from './num'
import { builtinVars, need } from './registry'

/** v as a container of elem holds it: a text by its number. */
export function elemIn(elem: string, v: Cx, fn: string): Cx {
  if (!given(v) || isNaX(v)) return v
  if (elem === 'string') {
    if (v.k !== kStr) bad(v.tok, `${fn} takes text here`)
    const s = v.s
    return numX((m) => m.intern(s(m)))
  }
  if (v.k !== kFloat) bad(v.tok, `${fn} takes a number here`)
  return v
}

/** An element of a container r, f its number, as a value. */
export function elemOut(r: Ref, f: NumFn): Cx {
  if (r.elem === 'string') return textX((m) => m.text(f(m)))
  const out = numX(f)
  out.ref = elemRef(r)
  out.bool = r.elem === 'bool'
  return out
}

/** Whether a container of elem holds what lives only while it is reached. */
export function holdsRefs(c: Compiler, elem: string): boolean {
  return elem === 'chart.point' || c.types.has(elem)
}

type V = [number, number, number]

interface ArrOp {
  /** what it is given after the array */
  params: string[]
  /** how many of params a call must give */
  required?: number
  /** kFloat a value, kVoid nothing */
  gives: number
  /** the value is an array's id, of what the array holds */
  newArr?: boolean
  /** the value is one of its elements */
  elem?: boolean
  /** what it changes of the array, noted before it runs */
  change?: 'length' | 'pop' | 'set' | 'all'
  run: (m: Machine, id: number, a: number[], v: V) => number
}

function numbers(a: number[]): number[] {
  return a.filter((v) => v === v)
}

export function sorted(a: ArrayLike<number>): Float64Array {
  let k = 0
  const s = new Float64Array(a.length)
  for (let i = 0; i < a.length; i++) if (a[i] === a[i]) s[k++] = a[i]
  return s.subarray(0, k).sort()
}

/** TradingView's percentile p of a by linear interpolation: the 1-based rank
 *  n·p/100 + 0.5 of a sorted with its na last, held to the ends. A rank between
 *  two values is na where a holds any na; an empty a or na p is na. */
function percentileLinear(a: number[], p: number): number {
  const n = a.length
  if (n === 0 || p !== p) return nan
  const s = sorted(a)
  let pos = (n * p) / 100 + 0.5
  const r = round(pos)
  if (Math.abs(pos - r) < 1e-9) pos = r
  if (pos <= 1) return s.length === 0 ? nan : s[0]
  if (pos >= n) return s.length < n ? nan : s[n - 1]
  const lo = Math.trunc(pos)
  const frac = pos - lo
  if (frac === 0 && lo <= s.length) return s[lo - 1]
  if (frac === 0 || s.length < n) return nan
  return s[lo - 1] * (1 - frac) + s[lo] * frac
}

function variance(a: number[], biased: number): number {
  const s = numbers(a)
  const n = s.length
  if (n === 0 || (biased === 0 && n < 2)) return nan
  let mean = 0
  for (const v of s) mean += v
  mean /= n
  let sq = 0
  for (const v of s) sq += (v - mean) * (v - mean)
  return sq / (biased === 0 ? n - 1 : n)
}

const nzOr = (v: number, d: number) => (v !== v ? d : v)

const less = (x: number, y: number) => (x !== x && y === y) || x < y

/** Where t is in the ascending a, or would be. */
function search(a: number[], t: number): [number, boolean] {
  let lo = 0
  let hi = a.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (less(a[mid], t)) lo = mid + 1
    else hi = mid
  }
  return [lo, lo < a.length && eqNa(a[lo], t)]
}

/** Orders numbers, na last. */
export function byNumber(desc: boolean): (x: number, y: number) => number {
  return (x, y) => {
    if (x !== x || y !== y) return (x !== x ? 1 : 0) - (y !== y ? 1 : 0)
    if (desc) return x > y ? -1 : x < y ? 1 : 0
    return x < y ? -1 : x > y ? 1 : 0
  }
}

/** Orders texts by their characters' codes. */
export function byText(a: string, b: string): number {
  if (a === b) return 0
  const n = Math.min(a.length, b.length)
  for (let i = 0; i < n; i++) {
    const x = a.charCodeAt(i)
    const y = b.charCodeAt(i)
    if (x === y) continue
    // Characters past the basic plane, kept as surrogates, sort after all.
    const sx = x >= 0xd800 && x < 0xe000
    const sy = y >= 0xd800 && y < 0xe000
    if (sx !== sy) return sx ? 1 : -1
    return x < y ? -1 : 1
  }
  return a.length < b.length ? -1 : 1
}

function full(m: Machine, n: number) {
  if (n > maxArray) m.fail(`An array holds ${maxArray} elements at most`)
}

const value1 = ['value']
const val1 = ['val']

export const arrOps: Record<string, ArrOp> = {
  size: { params: [], gives: kFloat, run: (_m, _id, a) => a.length },
  get: { params: ['index'], gives: kFloat, elem: true, run: (m, _id, a, v) => a[m.index(v[0], a.length, a.length)] },
  set: {
    params: ['index', 'value'], gives: kVoid, change: 'set',
    run: (m, _id, a, v) => {
      a[m.index(v[0], a.length, a.length)] = v[1]
      return nan
    },
  },
  push: {
    params: value1, gives: kVoid, change: 'length',
    run: (m, _id, a, v) => {
      full(m, a.length + 1)
      m.budget.keep(1)
      a.push(v[0])
      return nan
    },
  },
  unshift: {
    params: value1, gives: kVoid, change: 'all',
    run: (m, _id, a, v) => {
      full(m, a.length + 1)
      m.budget.keep(1)
      a.unshift(v[0])
      return nan
    },
  },
  insert: {
    params: ['index', 'value'], gives: kVoid, change: 'all',
    run: (m, _id, a, v) => {
      const k = m.index(v[0], a.length, a.length + 1)
      full(m, a.length + 1)
      m.budget.keep(1)
      a.splice(k, 0, v[1])
      return nan
    },
  },
  pop: {
    params: [], gives: kFloat, elem: true, change: 'pop',
    run: (m, _id, a) => {
      m.index(a.length - 1, a.length, a.length)
      m.budget.free(1)
      return a.pop()!
    },
  },
  shift: {
    params: [], gives: kFloat, elem: true, change: 'all',
    run: (m, _id, a) => {
      m.index(0, a.length, a.length)
      m.budget.free(1)
      return a.shift()!
    },
  },
  remove: {
    params: ['index'], gives: kFloat, elem: true, change: 'all',
    run: (m, _id, a, v) => {
      const k = m.index(v[0], a.length, a.length)
      m.budget.free(1)
      return a.splice(k, 1)[0]
    },
  },
  clear: {
    params: [], gives: kVoid, change: 'all',
    run: (m, _id, a) => {
      m.budget.free(a.length)
      a.length = 0
      return nan
    },
  },
  first: { params: [], gives: kFloat, elem: true, run: (m, _id, a) => a[m.index(0, a.length, a.length)] },
  last: { params: [], gives: kFloat, elem: true, run: (m, _id, a) => a[m.index(a.length - 1, a.length, a.length)] },
  indexof: { params: value1, gives: kFloat, run: (_m, _id, a, v) => (v[0] === v[0] ? a.indexOf(v[0]) : a.findIndex((x) => x !== x)) },
  lastindexof: {
    params: value1, gives: kFloat,
    run: (_m, _id, a, v) => {
      for (let k = a.length - 1; k >= 0; k--) if (eqNa(a[k], v[0])) return k
      return -1
    },
  },
  // On an array sorted ascending: where value is, or -1; binary_search_leftmost
  // the element left of where it would be, binary_search_rightmost right of it.
  binary_search: {
    params: val1, gives: kFloat,
    run: (_m, _id, a, v) => {
      const [i, ok] = search(a, v[0])
      return ok ? i : -1
    },
  },
  binary_search_leftmost: {
    params: val1, gives: kFloat,
    run: (_m, _id, a, v) => {
      const [i, ok] = search(a, v[0])
      return ok ? i : i - 1
    },
  },
  binary_search_rightmost: {
    params: val1, gives: kFloat,
    run: (_m, _id, a, v) => {
      let lo = 0
      let hi = a.length
      while (lo < hi) {
        const mid = (lo + hi) >> 1
        if (a[mid] <= v[0]) lo = mid + 1
        else hi = mid
      }
      return lo > 0 && a[lo - 1] === v[0] ? lo - 1 : lo
    },
  },
  includes: { params: value1, gives: kFloat, run: (_m, _id, a, v) => (a.includes(v[0]) ? 1 : 0) },
  min: {
    params: ['nth'], gives: kFloat,
    run: (_m, _id, a, v) => {
      const s = sorted(a)
      return s[toInt(nzOr(v[0], 0))] ?? nan
    },
  },
  max: {
    params: ['nth'], gives: kFloat,
    run: (_m, _id, a, v) => {
      const s = sorted(a)
      return s[s.length - 1 - toInt(nzOr(v[0], 0))] ?? nan
    },
  },
  range: {
    params: [], gives: kFloat,
    run: (_m, _id, a) => {
      const s = sorted(a)
      return s.length > 0 ? s[s.length - 1] - s[0] : nan
    },
  },
  sum: {
    params: [], gives: kFloat,
    run: (_m, _id, a) => {
      let t = 0
      for (const x of a) if (x === x) t += x
      return t
    },
  },
  avg: {
    params: [], gives: kFloat,
    run: (_m, _id, a) => {
      let t = 0
      let n = 0
      for (const x of a) {
        if (x !== x) continue
        t += x
        n++
      }
      return n === 0 ? nan : t / n
    },
  },
  median: {
    params: [], gives: kFloat,
    run: (_m, _id, a) => {
      const s = sorted(a)
      const n = s.length
      if (n === 0) return nan
      return n % 2 === 1 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2
    },
  },
  percentile_linear_interpolation: {
    params: ['percentage'], required: 1, gives: kFloat,
    run: (m, _id, a, v) => {
      const p = v[0]
      if (p < 0 || p > 100) m.fail(`array.percentile_linear_interpolation's percentage must be from 0 to 100, not ${show(p)}`)
      return percentileLinear(a, p)
    },
  },
  variance: { params: ['biased'], gives: kFloat, run: (_m, _id, a, v) => variance(a, nzOr(v[0], 1)) },
  stdev: { params: ['biased'], gives: kFloat, run: (_m, _id, a, v) => Math.sqrt(variance(a, nzOr(v[0], 1))) },
  reverse: {
    params: [], gives: kVoid, change: 'all',
    run: (_m, _id, a) => {
      a.reverse()
      return nan
    },
  },
  sort: {
    params: ['order'], gives: kVoid, change: 'all',
    run: (_m, _id, a, v) => {
      a.sort(byNumber(v[0] < 0))
      return nan
    },
  },
  fill: {
    params: ['value', 'index_from', 'index_to'], gives: kVoid, change: 'all',
    run: (m, _id, a, v) => {
      const from = v[1] === v[1] ? m.index(v[1], a.length, a.length + 1) : 0
      const to = v[2] === v[2] ? m.index(v[2], a.length, a.length + 1) : a.length
      for (let k = from; k < to; k++) a[k] = v[0]
      return nan
    },
  },
  copy: { params: [], gives: kFloat, newArr: true, run: (m, id, a) => m.newArray(a.slice(), m.arrs.refs.has(id)) },
  // slice is a copy of the part: changing it leaves the array as it was, where
  // Pine's is the part itself.
  slice: {
    params: ['index_from', 'index_to'], gives: kFloat, newArr: true,
    run: (m, id, a, v) => {
      const from = m.index(v[0], a.length, a.length + 1)
      const to = m.index(v[1], a.length, a.length + 1)
      if (to < from) m.fail(`Array index ${show(v[1])} is out of range (the array has ${a.length} elements)`)
      return m.newArray(a.slice(from, to), m.arrs.refs.has(id))
    },
  },
  concat: {
    params: ['id2'], gives: kFloat, newArr: true, change: 'length',
    run: (m, id, a, v) => {
      const b = m.array(v[0])
      const n = b.length
      full(m, a.length + n)
      m.budget.keep(n)
      for (let i = 0; i < n; i++) a.push(b[i])
      return id
    },
  },
}

// The element types an array.new_… can hold: every one but string is kept as
// numbers.
const arrayElems: Record<string, number> = {
  float: nan, int: nan, bool: 0, color: nan, line: nan, label: nan, box: nan, linefill: nan, table: nan, polyline: nan, 'chart.point': nan,
}

builtinVars['order.ascending'] = () => konstX(1)
builtinVars['order.descending'] = () => konstX(-1)

/** The parameters of array functions that take an element. */
const elemParams = new Set(['value', 'val', 'initial_value', 'value…'])

/** Compiles array.name(…), or recv.name(…) for an array recv. */
export function arrayCall(c: Compiler, name: string, recv: Cx | null, x: CallX, sc: Scope): Cx {
  c.s.arrays = true
  const fn = 'array.' + name
  if (name.startsWith('new_') || name === 'from') {
    if (recv) bad(x.t, `Unknown function ${fn}`)
    let elem = name === 'from' ? '' : name.slice(4)
    let params = ['size', 'initial_value']
    let def = nan
    if (name === 'from') params = ['value…']
    else if (c.types.has(elem) || c.enums.has(elem) || elem === 'string') def = nan
    else if (Object.hasOwn(arrayElems, elem)) def = arrayElems[elem]
    else bad(x.t, `Unknown function ${fn}`)
    let a = c.args(x, params, sc)
    if (name === 'from' && a.length > 0) elem = a[0].k === kStr ? 'string' : a[0].bool ? 'bool' : a[0].ref.obj
    a = arrayArgs(x, elem, params, a)
    const refs = holdsRefs(c, elem)
    if (name === 'from') {
      const xs = a.filter(given)
      const out = numX((m) => m.newArray(xs.map((e) => e.f(m)), refs))
      out.ref = arrRef(elem)
      return out
    }
    const [size, init] = a
    const out = numX((m) => {
      const n = given(size) ? size.f(m) : 0
      const v = given(init) ? init.f(m) : def
      if (n !== n || n < 0 || n > maxArray) m.fail(`${show(n)} is not a valid array size`)
      return m.newArray(new Array<number>(Math.trunc(n)).fill(v), refs)
    })
    out.ref = arrRef(elem)
    return out
  }
  const join = name === 'join'
  if (!join && !Object.hasOwn(arrOps, name)) bad(x.t, `Unknown function ${fn}`)
  const op: ArrOp = join ? { params: ['separator'], gives: kStr, run: () => nan } : arrOps[name]
  let a = c.args(x, recv ? op.params : ['id', ...op.params], sc)
  if (recv) a = [recv, ...a]
  need(x, a.slice(1), op.params, op.params.slice(0, op.required ?? 0))
  const id = a[0]
  if (!given(id) || ((!id.ref.arr || id.ref.coll !== '') && !isNaX(id))) bad(x.t, `${fn}'s first argument must be an array`)
  const elem = id.ref.elem
  const rest = arrayArgs(x, elem, op.params, a.slice(1))
  op.params.forEach((p, i) => {
    if ((p === 'id2') !== rest[i].ref.arr && given(rest[i]) && !isNaX(rest[i])) bad(rest[i].tok, `${fn}'s argument ${p} is of the wrong kind`)
  })
  const idf = id.f
  if (join) {
    const sep = rest[0]
    return textX((m) => {
      const v = m.array(idf(m))
      m.budget.spend(v.length)
      const s = given(sep) ? sep.s(m) : ''
      const out = v.map((e) => (elem === 'string' ? m.text(e) : elem === 'bool' ? boolText(e) : numText(e))).join(s)
      return m.fit(out)
    })
  }
  let act = op.run
  if (name === 'sort' && elem === 'string') {
    // by the texts, not their numbers
    act = (m, _id, a, v) => {
      if (v[0] < 0) a.sort((x, y) => byText(m.text(y), m.text(x)))
      else a.sort((x, y) => byText(m.text(x), m.text(y)))
      return nan
    }
  }
  const [f0, f1, f2] = [0, 1, 2].map((i) => (i < rest.length && given(rest[i]) ? rest[i].f : null))
  const change = op.change
  const quick = name === 'size' || name === 'get' || name === 'set' || name === 'push' || name === 'pop' || name === 'first' || name === 'last'
  const run: NumFn = (m) => {
    const v: V = [f0 ? f0(m) : nan, f1 ? f1(m) : nan, f2 ? f2(m) : nan]
    const h = idf(m)
    const a = m.array(h)
    if (!quick) m.budget.spend(a.length)
    if (change !== undefined && m.arrs.recording) {
      if (change === 'length') m.arrs.changing(h, -1, false)
      else if (change === 'pop') m.arrs.changing(h, a.length - 1, false)
      else if (change === 'set') m.arrs.changing(h, m.index(v[0], a.length, a.length), false)
      else m.arrs.changing(h, -1, true)
    }
    return act(m, h, a, v)
  }
  if (op.gives === kVoid) {
    const out = new CxClass(kVoid)
    out.f = run
    return out
  }
  if (op.elem) return elemOut(id.ref, run)
  const out = numX(run)
  if (op.newArr) out.ref = id.ref
  return out
}

/** A call's arguments to params as an array of elem takes them: an element as
 *  the array holds it, separator text, the rest numbers. */
function arrayArgs(x: CallX, elem: string, params: string[], a: Cx[]): Cx[] {
  return a.map((v, i) => {
    const p = params[clamp(i, 0, params.length - 1)]
    if (elemParams.has(p)) return elemIn(elem, v, x.fn)
    if (p === 'separator') {
      if (given(v) && v.k !== kStr) bad(v.tok, `${x.fn}'s argument ${p} must be text`)
    } else if (given(v) && v.k !== kFloat) {
      bad(v.tok, `${x.fn}'s arguments must be numbers`)
    }
    return v
  })
}

/** Compiles for x in a and for [i, x] in a. */
export function forIn(c: Compiler, st: ForInS, sc: Scope): Act {
  const arr = c.expr(st.arr, sc)
  const isMap = arr.ref.coll === 'map'
  if (!arr.ref.arr || arr.ref.coll === 'matrix') bad(st.arr.t, 'for … in must be followed by an array or a map')
  if (isMap && st.idx === '') bad(st.t, 'A map is looped over as for [key, value] in m')
  const inner = new Scope(sc)
  // Declares name, a variable of type elem, and gives what sets it.
  const bind = (name: string, elem: string, r: Ref, tok: Span): ((m: Machine, v: number) => void) => {
    if (elem === 'string') {
      const slot = c.newStr()
      inner.vars.set(name, variable(kStr, slot, tok))
      return (m, v) => {
        m.str[slot] = m.text(v)
      }
    }
    const slot = c.newLocal(false)
    inner.vars.set(name, variable(kFloat, slot, tok, { ref: r, bool: elem === 'bool' }))
    return (m, v) => {
      m.regs[slot] = v
    }
  }
  const setIdx = st.idx !== '' ? bind(st.idx, isMap ? arr.ref.key : '', isMap ? keyRef(c, arr.ref.key) : noRef, st.t) : null
  const setVal = bind(st.v, arr.ref.elem, elemRef(arr.ref), st.t)
  const { body, cost } = c.loopBody(st.body, inner)
  const step = isMap ? 2 : 1 // a map's keys and values in turn
  const idf = arr.f
  return (m) => {
    const id = idf(m)
    for (let n = 0; ; n++) {
      const a = m.array(id)
      const at = n * step
      if (at >= a.length) return
      m.loop(n, cost)
      if (isMap) setIdx!(m, a[at])
      else if (setIdx) setIdx(m, n)
      setVal(m, a[at + step - 1])
      runBlock(m, body)
      if (m.jump === jumpBreak) {
        m.jump = 0
        return
      }
      m.jump = 0
    }
  }
}

/** What a map's key refers to: an enum's field, or nothing. */
function keyRef(c: Compiler, key: string): Ref {
  return c.enums.has(key) ? { ...noRef, obj: key } : noRef
}
