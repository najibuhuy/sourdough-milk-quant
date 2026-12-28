// Pine Script engine, a TypeScript port of OpenBar's work/pine.
// MIT License, Copyright (c) 2026 margbug01. See LICENSE-OpenBar.

import { arrOps, byNumber, elemIn, elemOut, holdsRefs } from './array'
import type { CallX } from './ast'
import type { Compiler } from './compile'
import { Cx, arrRef, given, isNaX, kFloat, kVoid, konstX, maxArray, noRef, numX, type Machine, type NumFn, type Ref, type Scope } from './core'
import { bad } from './err'
import { nan, show } from './num'
import { need } from './registry'
import { typeRef } from './udt'

// Maps are kept as arrays are, among the machine's arrays, so that they roll
// back, are swept and are capped as arrays are: their keys and values in turn,
// [k0, v0, k1, v1, …], in the order put, as Pine keeps them.

/** The place of key's pair in the map a, -1 for none. */
function mapAt(m: Machine, a: number[], key: number): number {
  const n = a.length
  m.budget.spend(n >> 3)
  if (key !== key) {
    for (let i = 0; i < n; i += 2) if (a[i] !== a[i]) return i
    return -1
  }
  for (let i = 0; i < n; i += 2) if (a[i] === key) return i
  return -1
}

/** What the map functions take after the map. */
const mapParams: Record<string, string[]> = {
  put: ['key', 'value'], get: ['key'], contains: ['key'], remove: ['key'], put_all: ['id2'],
  size: [], keys: [], values: [], clear: [], copy: [],
}

function voidOf(f: NumFn): Cx {
  const v = new Cx(kVoid)
  v.f = f
  return v
}

/** Compiles map.name(…), or recv.name(…) for a map recv; map.new<string,float>()
 *  comes as name new<string,float>. */
export function mapCall(c: Compiler, name: string, recv: Cx | null, x: CallX, sc: Scope): Cx {
  c.s.arrays = true
  const fn = 'map.' + name
  if (!recv && (name === 'new' || name.startsWith('new<'))) {
    if (name === 'new') bad(x.t, 'map.new needs its key and value types, as map.new<string, float>()')
    const r = typeRef(c, 'map' + name.slice(3), x.t).ref
    c.args(x, [], sc)
    const refs = holdsRefs(c, r.elem)
    const out = numX((m) => m.newArray([], refs))
    out.ref = r
    return out
  }
  if (!Object.hasOwn(mapParams, name)) bad(x.t, `Unknown function ${fn}`)
  const params = mapParams[name]
  let a = c.args(x, recv ? params : ['id', ...params], sc)
  if (recv) a = [recv, ...a]
  const id = a[0]
  if (!given(id) || ((!id.ref.arr || id.ref.coll !== 'map') && !isNaX(id))) bad(x.t, `The first argument of ${fn} must be a map`)
  const rest = a.slice(1)
  params.forEach((p, i) => {
    if (p === 'key') rest[i] = elemIn(id.ref.key, rest[i], fn)
    else if (p === 'value') rest[i] = elemIn(id.ref.elem, rest[i], fn)
    else if (given(rest[i]) && (!rest[i].ref.arr || rest[i].ref.coll !== 'map')) bad(rest[i].tok, `${fn}'s argument ${p} is of the wrong kind`)
  })
  need(x, rest, params, params)
  const h = id.f
  const key = rest.length > 0 ? rest[0].f : h
  const val = rest.length > 0 ? rest[rest.length - 1].f : h
  const value: Ref = { ...noRef, elem: id.ref.elem }
  switch (name) {
    case 'size':
      return numX((m) => m.array(h(m)).length / 2)
    case 'contains':
      return numX((m) => (mapAt(m, m.array(h(m)), key(m)) >= 0 ? 1 : 0))
    case 'get':
      return elemOut(value, (m) => {
        const a = m.array(h(m))
        const i = mapAt(m, a, key(m))
        return i >= 0 ? a[i + 1] : nan
      })
    case 'put': // the value it replaced, na for none
      return elemOut(value, (m) => {
        const id = h(m)
        const k = key(m)
        return mapPut(m, id, k, val(m))
      })
    case 'remove': // the value it held, na for none
      return elemOut(value, (m) => {
        const id = h(m)
        const a = m.array(id)
        const i = mapAt(m, a, key(m))
        if (i < 0) return nan
        m.arrs.changing(id, -1, true)
        m.budget.free(2)
        return a.splice(i, 2)[1]
      })
    case 'clear':
      return voidOf((m) => {
        const id = h(m)
        const a = m.array(id)
        m.arrs.changing(id, -1, true)
        m.budget.free(a.length)
        a.length = 0
        return nan
      })
    case 'put_all':
      return voidOf((m) => {
        const id = h(m)
        const from = m.array(val(m)).slice()
        for (let i = 0; i < from.length; i += 2) mapPut(m, id, from[i], from[i + 1])
        return nan
      })
    case 'copy': {
      const out = numX((m) => {
        const id = h(m)
        return m.newArray(m.array(id).slice(), m.arrs.refs.has(id))
      })
      out.ref = id.ref
      return out
    }
  }
  // keys and values: arrays of them, in the order put.
  const at = name === 'values' ? 1 : 0
  const elem = at === 1 ? id.ref.elem : id.ref.key
  const refs = holdsRefs(c, elem)
  const out = numX((m) => {
    const a = m.array(h(m))
    const v: number[] = []
    for (let i = at; i < a.length; i += 2) v.push(a[i])
    return m.newArray(v, refs)
  })
  out.ref = arrRef(elem)
  return out
}

/** Puts v at k in the map id, and gives the value it replaced. */
function mapPut(m: Machine, id: number, k: number, v: number): number {
  const a = m.array(id)
  const i = mapAt(m, a, k)
  if (i >= 0) {
    const old = a[i + 1]
    m.arrs.changing(id, i + 1, false)
    a[i + 1] = v
    return old
  }
  m.arrs.changing(id, -1, false)
  if (a.length + 2 > maxArray) m.fail(`An array holds ${maxArray} elements at most`)
  m.budget.keep(2)
  a.push(k, v)
  return nan
}

// Matrices are kept among the arrays too: their rows and columns, then their
// elements row by row.

/** A matrix's size, and a copy of its elements, row by row. */
interface Mat {
  rows: number
  cols: number
  data: number[]
}

function matrix(m: Machine, id: number): Mat {
  const s = m.array(id)
  m.budget.spend(s.length)
  return { rows: s[0], cols: s[1], data: s.slice(2) }
}

/** Keeps a new matrix. */
function newMatrix(m: Machine, rows: number, cols: number, data: number[]): number {
  return m.newArray([rows, cols, ...data], false)
}

/** Keeps a as the matrix id now is. */
function setMatrix(m: Machine, id: number, a: Mat) {
  m.arrs.changing(id, -1, true)
  const s = m.array(id)
  if (a.data.length + 2 > maxArray) m.fail(`An array holds ${maxArray} elements at most`)
  m.budget.keep(a.data.length + 2 - s.length)
  s.length = 0
  s.push(a.rows, a.cols)
  for (const v of a.data) s.push(v)
}

/** What each matrix function takes after the matrix, and how many of them a
 *  call must give. */
const matParams: Record<string, [string[], number]> = {
  get: [['row', 'column'], 2], set: [['row', 'column', 'value'], 3],
  rows: [[], 0], columns: [[], 0], elements_count: [[], 0], is_square: [[], 0],
  row: [['row'], 1], col: [['column'], 1],
  add_row: [['row', 'array_id'], 0], add_col: [['column', 'array_id'], 0],
  remove_row: [['row'], 0], remove_col: [['column'], 0],
  fill: [['value', 'from_row', 'to_row', 'from_column', 'to_column'], 1],
  copy: [[], 0], reverse: [[], 0], transpose: [[], 0],
  submatrix: [['from_row', 'to_row', 'from_column', 'to_column'], 0],
  reshape: [['rows', 'columns'], 2],
  swap_rows: [['row1', 'row2'], 2], swap_columns: [['column1', 'column2'], 2],
  concat: [['id2'], 1], sum: [['id2'], 1], diff: [['id2'], 1], mult: [['id2'], 1],
  avg: [[], 0], min: [[], 0], max: [[], 0], median: [[], 0], det: [[], 0], inv: [[], 0], trace: [[], 0],
  sort: [['column', 'order'], 0],
}

/** The matrix functions of numbers only. */
const matNumeric = new Set(['sum', 'diff', 'mult', 'avg', 'min', 'max', 'median', 'det', 'inv', 'trace', 'sort'])
const matVoid = new Set(['set', 'add_row', 'add_col', 'fill', 'reverse', 'reshape', 'swap_rows', 'swap_columns', 'sort'])

/** Compiles matrix.name(…), or recv.name(…) for a matrix recv;
 *  matrix.new<float>(…) comes as name new<float>. */
export function matrixCall(c: Compiler, name: string, recv: Cx | null, x: CallX, sc: Scope): Cx {
  c.s.arrays = true
  const fn = 'matrix.' + name
  if (!recv && (name === 'new' || name.startsWith('new<'))) {
    const elem = name === 'new' ? 'float' : name.slice(4, -1)
    const r = typeRef(c, `matrix<${elem}>`, x.t).ref
    const a = c.args(x, ['rows', 'columns', 'initial_value'], sc)
    a[2] = elemIn(r.elem, a[2], fn)
    for (const i of [0, 1]) if (given(a[i]) && a[i].k !== kFloat) bad(a[i].tok, `${fn}'s argument ${['rows', 'columns'][i]} must be a number`)
    const [rows, cols, init] = [given(a[0]) ? a[0] : konstX(0), given(a[1]) ? a[1] : konstX(0), given(a[2]) ? a[2] : konstX(nan)]
    const out = numX((m) => {
      const r = rows.f(m)
      const c = cols.f(m)
      const v = init.f(m)
      if (r !== r || c !== c || r < 0 || c < 0 || !(r * c <= maxArray - 2)) m.fail(`Wrong matrix size ${show(r)}×${show(c)}`)
      const [nr, nc] = [Math.trunc(r), Math.trunc(c)]
      return newMatrix(m, nr, nc, new Array<number>(nr * nc).fill(v))
    })
    out.ref = r
    return out
  }
  if (!Object.hasOwn(matParams, name)) bad(x.t, `Unknown function ${fn}`)
  const [params, required] = matParams[name]
  let a = c.args(x, recv ? params : ['id', ...params], sc)
  if (recv) a = [recv, ...a]
  const id = a[0]
  const rest = a.slice(1)
  if (!given(id) || ((!id.ref.arr || id.ref.coll !== 'matrix') && !isNaX(id))) bad(x.t, `The first argument of ${fn} must be a matrix`)
  if (matNumeric.has(name) && id.ref.elem === 'string') bad(x.t, `${fn} works on matrices of numbers only`)
  let other = noRef // what id2 or array_id is
  params.forEach((p, i) => {
    const v = rest[i]
    if (p === 'value') {
      rest[i] = elemIn(id.ref.elem, v, fn)
    } else if (p === 'array_id') {
      if (given(v) && !isNaX(v) && (!v.ref.arr || v.ref.coll !== '')) bad(v.tok, `${fn}'s argument ${p} must be an array`)
    } else if (p === 'id2') {
      // a matrix; a number too to add, take or multiply; an array too to multiply
      other = v.ref
      const isMatrix = v.ref.arr && v.ref.coll === 'matrix'
      const isNumber = name !== 'concat' && !v.ref.arr && v.k === kFloat
      const isArray = name === 'mult' && v.ref.arr && v.ref.coll === ''
      if (!isMatrix && !isNumber && !isArray) bad(v.tok ?? x.t, `${fn}'s argument ${p} is of the wrong kind`)
    } else if (given(v) && v.k !== kFloat) {
      bad(v.tok, `${fn}'s argument ${p} must be a number`)
    }
  })
  need(x, rest, params, params.slice(0, required))
  const h = id.f
  const fs = rest.map((e) => (given(e) ? e.f : null))
  let f: NumFn
  if (name === 'get') {
    const [r, k] = [fs[0]!, fs[1]!]
    f = (m) => {
      const [rv, kv] = [r(m), k(m)]
      const s = m.array(h(m))
      return s[2 + m.index(rv, s[0], s[0]) * s[1] + m.index(kv, s[1], s[1])]
    }
  } else if (name === 'set') {
    const [r, k, v] = [fs[0]!, fs[1]!, fs[2]!]
    f = (m) => {
      const [rv, kv, x] = [r(m), k(m), v(m)]
      const id = h(m)
      const s = m.array(id)
      const i = 2 + m.index(rv, s[0], s[0]) * s[1] + m.index(kv, s[1], s[1])
      m.arrs.changing(id, i, false)
      s[i] = x
      return nan
    }
  } else if (name === 'rows') {
    f = (m) => m.array(h(m))[0]
  } else if (name === 'columns') {
    f = (m) => m.array(h(m))[1]
  } else if (name === 'elements_count') {
    f = (m) => m.array(h(m)).length - 2
  } else {
    const run = matRun(name, other)
    f = (m) => {
      const v = fs.map((e) => (e ? e(m) : nan))
      const id = h(m)
      return run(m, id, matrix(m, id), v)
    }
  }
  if (matVoid.has(name)) return voidOf(f)
  if (name === 'get') return elemOut(id.ref, f)
  const out = numX(f)
  switch (name) {
    case 'row':
    case 'col':
    case 'remove_row':
    case 'remove_col':
      out.ref = arrRef(id.ref.elem)
      break
    case 'copy':
    case 'submatrix':
    case 'transpose':
    case 'concat':
    case 'sum':
    case 'diff':
    case 'inv':
      out.ref = id.ref
      break
    case 'mult': // a matrix times a column: an array
      out.ref = other.arr && other.coll === '' ? arrRef(id.ref.elem) : id.ref
  }
  return out
}

type MatFn = (m: Machine, id: number, a: Mat, v: number[]) => number

/** What the matrix function name does to the matrix id, a, with its other
 *  arguments v; other is what its id2 refers to. */
function matRun(name: string, other: Ref): MatFn {
  // The rows or columns from v[i] up to v[i+1], all of n when not given.
  const span = (m: Machine, v: number[], i: number, n: number): [number, number] => {
    const from = v[i] === v[i] ? m.index(v[i], n, n + 1) : 0
    const to = v[i + 1] === v[i + 1] ? m.index(v[i + 1], n, n + 1) : n
    if (to < from) m.fail(`Wrong matrix range ${show(v[i])} to ${show(v[i + 1])}`)
    return [from, to]
  }
  // A new matrix of a's size, op of a's elements and b's (a matrix's of the
  // same size, or a number for every one).
  const each =
    (op: (x: number, y: number) => number): MatFn =>
    (m, _id, a, v) => {
      const b = other.arr ? matrix(m, v[0]) : null
      if (b && a.data.length > 0 && (b.rows !== a.rows || b.cols !== a.cols)) {
        m.fail(`The matrices differ in size: ${a.rows}×${a.cols} and ${b.rows}×${b.cols}`)
      }
      return newMatrix(m, a.rows, a.cols, a.data.map((x, i) => op(x, b ? b.data[i] : v[0])))
    }
  switch (name) {
    case 'is_square':
      return (_m, _id, a) => (a.rows === a.cols ? 1 : 0)
    case 'row':
    case 'remove_row':
      return (m, id, a, v) => {
        const r = v[0] === v[0] || name === 'row' ? m.index(v[0], a.rows, a.rows) : a.rows - 1
        if (r < 0) m.fail('The matrix has no rows')
        const got = a.data.slice(r * a.cols, (r + 1) * a.cols)
        if (name === 'remove_row') {
          a.data.splice(r * a.cols, a.cols)
          a.rows--
          if (a.rows === 0) a.cols = 0
          setMatrix(m, id, a)
        }
        return m.newArray(got, false)
      }
    case 'col':
    case 'remove_col':
      return (m, id, a, v) => {
        const c = v[0] === v[0] || name === 'col' ? m.index(v[0], a.cols, a.cols) : a.cols - 1
        if (c < 0) m.fail('The matrix has no columns')
        const got: number[] = []
        for (let r = 0; r < a.rows; r++) got.push(a.data[r * a.cols + c])
        if (name === 'remove_col') {
          a.data = a.data.filter((_, i) => i % a.cols !== c)
          a.cols--
          if (a.cols === 0) a.rows = 0
          setMatrix(m, id, a)
        }
        return m.newArray(got, false)
      }
    case 'add_row':
      return (m, id, a, v) => {
        const r = v[0] === v[0] ? m.index(v[0], a.rows, a.rows + 1) : a.rows
        const add = lineOf(m, v[1], a.cols, a.rows === 0)
        if (a.rows === 0) a.cols = add.length
        a.data = [...a.data.slice(0, r * a.cols), ...add, ...a.data.slice(r * a.cols)]
        a.rows++
        setMatrix(m, id, a)
        return nan
      }
    case 'add_col':
      return (m, id, a, v) => {
        const c = v[0] === v[0] ? m.index(v[0], a.cols, a.cols + 1) : a.cols
        const add = lineOf(m, v[1], a.rows, a.cols === 0)
        if (a.cols === 0) a.rows = add.length
        const data: number[] = []
        for (let r = 0; r < a.rows; r++) {
          for (let k = 0; k < c; k++) data.push(a.data[r * a.cols + k])
          data.push(add[r])
          for (let k = c; k < a.cols; k++) data.push(a.data[r * a.cols + k])
        }
        a.data = data
        a.cols++
        setMatrix(m, id, a)
        return nan
      }
    case 'fill':
      return (m, id, a, v) => {
        const [r0, r1] = span(m, v, 1, a.rows)
        const [c0, c1] = span(m, v, 3, a.cols)
        for (let r = r0; r < r1; r++) for (let c = c0; c < c1; c++) a.data[r * a.cols + c] = v[0]
        setMatrix(m, id, a)
        return nan
      }
    case 'copy':
      return (m, _id, a) => newMatrix(m, a.rows, a.cols, a.data)
    case 'submatrix':
      return (m, _id, a, v) => {
        const [r0, r1] = span(m, v, 0, a.rows)
        const [c0, c1] = span(m, v, 2, a.cols)
        const data: number[] = []
        for (let r = r0; r < r1; r++) for (let c = c0; c < c1; c++) data.push(a.data[r * a.cols + c])
        return newMatrix(m, r1 - r0, c1 - c0, data)
      }
    case 'reshape':
      return (m, id, a, v) => {
        if (v[0] * v[1] !== a.data.length) m.fail(`A matrix of ${a.data.length} elements cannot be reshaped to ${show(v[0])}×${show(v[1])}`)
        a.rows = Math.trunc(v[0])
        a.cols = Math.trunc(v[1])
        setMatrix(m, id, a)
        return nan
      }
    case 'reverse':
      return (m, id, a) => {
        a.data.reverse()
        setMatrix(m, id, a)
        return nan
      }
    case 'transpose':
      return (m, _id, a) => {
        const data = new Array<number>(a.data.length)
        for (let r = 0; r < a.rows; r++) for (let c = 0; c < a.cols; c++) data[c * a.rows + r] = a.data[r * a.cols + c]
        return newMatrix(m, a.cols, a.rows, data)
      }
    case 'swap_rows':
      return (m, id, a, v) => {
        const r1 = m.index(v[0], a.rows, a.rows)
        const r2 = m.index(v[1], a.rows, a.rows)
        for (let c = 0; c < a.cols; c++) swap(a.data, r1 * a.cols + c, r2 * a.cols + c)
        setMatrix(m, id, a)
        return nan
      }
    case 'swap_columns':
      return (m, id, a, v) => {
        const c1 = m.index(v[0], a.cols, a.cols)
        const c2 = m.index(v[1], a.cols, a.cols)
        for (let r = 0; r < a.rows; r++) swap(a.data, r * a.cols + c1, r * a.cols + c2)
        setMatrix(m, id, a)
        return nan
      }
    case 'concat': // id2's rows below id's, in id
      return (m, id, a, v) => {
        const b = matrix(m, v[0])
        if (a.cols !== b.cols && a.rows > 0) m.fail(`The matrices differ in columns: ${a.cols} and ${b.cols}`)
        setMatrix(m, id, { rows: a.rows + b.rows, cols: b.cols, data: a.data.concat(b.data) })
        return id
      }
    case 'sum':
      return each((x, y) => x + y)
    case 'diff':
      return each((x, y) => x - y)
    case 'mult':
      if (!other.arr) return each((x, y) => x * y)
      return (m, _id, a, v) => {
        let b: Mat
        if (other.coll === 'matrix') {
          b = matrix(m, v[0])
        } else {
          const data = m.array(v[0])
          b = { rows: data.length, cols: 1, data }
        }
        if (a.cols !== b.rows) m.fail(`matrix.mult: the left one's ${a.cols} columns must match the right one's ${b.rows} rows`)
        const data: number[] = []
        for (let r = 0; r < a.rows; r++) {
          m.budget.spend(a.cols * b.cols)
          for (let c = 0; c < b.cols; c++) {
            let t = 0
            for (let k = 0; k < a.cols; k++) t += a.data[r * a.cols + k] * b.data[k * b.cols + c]
            data.push(t)
          }
        }
        return other.coll === '' ? m.newArray(data, false) : newMatrix(m, a.rows, b.cols, data)
      }
    case 'avg':
    case 'min':
    case 'max':
    case 'median':
      return (m, id, a) => arrOps[name].run(m, id, a.data, [0, 0, 0])
    case 'trace':
      return (m, _id, a) => {
        square(m, a, 'matrix.trace')
        let t = 0
        for (let i = 0; i < a.rows; i++) t += a.data[i * a.cols + i]
        return t
      }
    case 'det':
      return (m, _id, a) => {
        square(m, a, 'matrix.det')
        return invert(m, a)[1]
      }
    case 'inv':
      return (m, _id, a) => {
        square(m, a, 'matrix.inv')
        const [inv, det] = invert(m, a)
        if (det === 0 || det !== det) inv.fill(nan)
        return newMatrix(m, a.rows, a.cols, inv)
      }
    case 'sort': // the rows, by the elements of column
      return (m, id, a, v) => {
        const c = v[0] === v[0] ? m.index(v[0], a.cols, a.cols) : 0
        const rows: number[][] = []
        for (let r = 0; r < a.rows; r++) rows.push(a.data.slice(r * a.cols, (r + 1) * a.cols))
        const by = byNumber(v[1] < 0)
        rows.sort((x, y) => by(x[c], y[c]))
        a.data = rows.flat()
        setMatrix(m, id, a)
        return nan
      }
  }
  throw new Error('matrix.' + name)
}

function swap(d: number[], i: number, j: number) {
  const t = d[i]
  d[i] = d[j]
  d[j] = t
}

/** The array id as a row or a column of n elements to add: of na when id is
 *  na; any length when the matrix is empty. */
function lineOf(m: Machine, id: number, n: number, empty: boolean): number[] {
  if (id !== id) return new Array<number>(n).fill(nan)
  const a = m.array(id).slice()
  if (!empty && a.length !== n) m.fail(`The array to add to the matrix has ${a.length} elements, not ${n}`)
  return a
}

function square(m: Machine, a: Mat, fn: string) {
  if (a.rows !== a.cols) m.fail(`${fn} needs a square matrix, not ${a.rows}×${a.cols}`)
}

/** The inverse of the square matrix a and its determinant, by Gauss–Jordan
 *  elimination with partial pivoting. */
function invert(m: Machine, a: Mat): [number[], number] {
  const n = a.rows
  const w = a.data.slice()
  const inv = new Array<number>(n * n).fill(0)
  for (let i = 0; i < n; i++) inv[i * n + i] = 1
  let det = 1
  for (let c = 0; c < n; c++) {
    m.budget.spend(n * n)
    let p = c
    for (let r = c + 1; r < n; r++) if (Math.abs(w[r * n + c]) > Math.abs(w[p * n + c])) p = r
    if (w[p * n + c] === 0) return [inv, 0]
    if (p !== c) {
      for (let k = 0; k < n; k++) {
        swap(w, p * n + k, c * n + k)
        swap(inv, p * n + k, c * n + k)
      }
      det = -det
    }
    const d = w[c * n + c]
    det *= d
    for (let k = 0; k < n; k++) {
      w[c * n + k] /= d
      inv[c * n + k] /= d
    }
    for (let r = 0; r < n; r++) {
      if (r === c) continue
      const f = w[r * n + c]
      for (let k = 0; k < n; k++) {
        w[r * n + k] -= f * w[c * n + k]
        inv[r * n + k] -= f * inv[c * n + k]
      }
    }
  }
  return [inv, det]
}

