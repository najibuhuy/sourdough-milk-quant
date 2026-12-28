// Pine Script engine, a TypeScript port of OpenBar's work/pine.
// MIT License, Copyright (c) 2026 margbug01. See LICENSE-OpenBar.

// Types of the script's own: type name, its fields below it. name.new(…) makes
// an object of one; a variable holding it holds its id, as for a drawing, and
// p.price reads a field of it, p.price := x sets it. An object lives while a
// var reaches it, through the objects and the arrays that var holds. Methods,
// method name(pivot this, …) =>, are functions called on their first
// parameter, as p.name(…).

import type { AssignS, CallX, EnumS, FuncS, TypeS } from './ast'
import type { Compiler } from './compile'
import {
  arrRef, elemRef, given, isNaX, kFloat, kStr, konstX, naRef, noRef, numX, objRef, objX, sameRef, strX, textX,
  type Act, type Cx, type Point, type Ref, type Scope, type UdtField, type Udt,
} from './core'
import { bad, CompileError, type Span } from './err'
import { nan } from './num'
import { arith } from './ops'
import { need } from './registry'

/** An enum is a type of the script's own whose values are its fields: enum
 *  name, its fields below it, each perhaps = "its title". A value is its
 *  field's place, a number the compiler knows as of the enum, so ==, switch
 *  and map keys take it as a number and str.tostring as its title. */
export interface EnumT {
  name: string
  fields: string[]
  /** the field's name when it has none */
  titles: string[]
}

export function declareEnum(c: Compiler, st: EnumS) {
  if (c.types.has(st.name) || c.enums.has(st.name)) bad(st.t, `The type ${st.name} is already defined`)
  const e: EnumT = { name: st.name, fields: [], titles: [] }
  st.fields.forEach((f, i) => {
    if (e.fields.includes(f.text)) bad(f, `The field ${f.text} is there twice`)
    let title = f.text
    const x = st.titles[i]
    if (x) {
      const v = c.expr(x, c.global)
      if (!v.konst || v.k !== kStr) bad(x.t, "An enum field's title must be fixed text")
      title = v.ks
    }
    e.fields.push(f.text)
    e.titles.push(title)
  })
  c.enums.set(st.name, e)
}

/** The field name of e, as name.field reads it. */
export function enumValue(e: EnumT, field: string, t: Span): Cx {
  const i = e.fields.indexOf(field)
  if (i < 0) bad(t, `${e.name} has no field ${field}`)
  const v = konstX(i)
  v.ref = objRef(e.name)
  v.tok = t
  return v
}

/** The title of the field at v; na's, ''. */
export function enumTitle(e: EnumT, v: number): string {
  return v === v ? (e.titles[Math.trunc(v)] ?? '') : ''
}

const drawings = new Set(['label', 'line', 'box', 'linefill', 'polyline', 'table', 'chart.point'])

/** What a value of the type typ, as written, refers to, and whether it is text. */
export function typeRef(c: Compiler, typ: string, t: Span | null): { ref: Ref; str: boolean } {
  if (typ.startsWith('array<')) {
    const elem = typ.slice(6, -1)
    typeRef(c, elem, t)
    return { ref: arrRef(elem), str: false }
  }
  if (typ.startsWith('map<')) {
    const args = typ.slice(4, -1)
    const cut = args.indexOf(',')
    const key = cut < 0 ? args : args.slice(0, cut)
    const elem = cut < 0 ? '' : args.slice(cut + 1)
    const kr = typeRef(c, key, t).ref
    if (!sameRef(kr, noRef) && !c.enums.has(kr.obj)) bad(t, "A map's keys must be numbers, text or enums")
    if (typeRef(c, elem, t).ref.arr) bad(t, "A map's values cannot be arrays, matrices or maps")
    return { ref: { ...arrRef(elem), coll: 'map', key }, str: false }
  }
  if (typ.startsWith('matrix<')) {
    const elem = typ.slice(7, -1)
    if (!sameRef(typeRef(c, elem, t).ref, noRef)) bad(t, 'Matrices hold numbers and text only')
    return { ref: { ...arrRef(elem), coll: 'matrix' }, str: false }
  }
  if (typ === 'string') return { ref: noRef, str: true }
  if (typ === 'int' || typ === 'float' || typ === 'bool' || typ === 'color') return { ref: noRef, str: false }
  if (!drawings.has(typ) && !c.types.has(typ) && !c.enums.has(typ)) bad(t, `Unknown type ${typ}`)
  return { ref: objRef(typ), str: false }
}

/** Lays out the fields of the type st defines, before any code compiles: a
 *  field can be of a type defined below. */
export function declareType(c: Compiler, st: TypeS) {
  const u = c.types.get(st.name)!
  for (const fd of st.fields) {
    if (u.fields.some((f) => f.name === fd.t.text)) bad(fd.t, `The field ${fd.t.text} is there twice`)
    const { ref, str } = typeRef(c, fd.typ, fd.t)
    u.fields.push({ name: fd.t.text, ref, bool: fd.typ === 'bool', str, at: str ? u.strs++ : u.nums++, def: naRef })
  }
}

/** Compiles the defaults of st's fields where st stands, in sc: as
 *  int barIndex = bar_index, they are worked out as new runs. */
export function defineType(c: Compiler, st: TypeS, sc: Scope) {
  const u = c.types.get(st.name)!
  st.fields.forEach((fd, i) => {
    const f = u.fields[i]
    if (fd.def) f.def = fit(f, c.expr(fd.def, sc), fd.def.t)
    else if (f.str) f.def = strX('')
    else f.def = konstX(fd.typ === 'bool' ? 0 : nan) // false, as version 6 has it
  })
  u.defined = true
}

/** v as the field f takes it. */
function fit(f: UdtField, v: Cx, t: Span | null): Cx {
  if (f.str && isNaX(v)) return strX('')
  if (f.str && v.k !== kStr) bad(t, `The field ${f.name} takes text`)
  if (!f.str && v.k !== kFloat) bad(t, `The field ${f.name} takes a number`)
  if (f.ref.arr && !v.ref.arr && !isNaX(v)) bad(t, `The field ${f.name} takes an array`)
  return v
}

/** What a chart.point holds, read as p.price. */
const pointFields: Record<string, (p: Point) => number> = {
  index: (p) => p.index,
  time: (p) => p.time,
  price: (p) => p.price,
}

/** Compiles recv.path, as p.price or set.settings.htf: the fields of objects
 *  of the script's own types, or of chart.points. */
export function fields(c: Compiler, recv: Cx, path: string, t: Span): Cx {
  for (const name of path.split('.')) recv = field(c, recv, name, t)
  return recv
}

function field(c: Compiler, recv: Cx, name: string, t: Span): Cx {
  const u = c.types.get(recv.ref.obj)
  if (recv.k !== kFloat || recv.ref.arr || u === undefined) {
    if (isNaX(recv)) return konstX(nan)
    const obj = recv.ref.obj
    const known = Object.hasOwn(pointFields, name) && recv.k === kFloat && !recv.ref.arr && (obj === '' || obj === 'chart.point')
    if (!known) {
      if (obj !== '') bad(t, `${obj} has no field ${name}`)
      bad(t, `Cannot read the field ${name}: this value is not known to be an object. Declare its type, as in pivot p = …`)
    }
    const id = recv.f
    const get = pointFields[name]
    return numX((m) => {
      const p = m.obj.points.get(id(m))
      return p === undefined ? nan : get(p)
    })
  }
  const f = u.fields.find((f) => f.name === name)
  if (f === undefined) bad(t, `${u.name} has no field ${name}`)
  const id = recv.f
  const at = f.at
  if (f.str) {
    return textX((m) => {
      const o = m.obj.udts.get(id(m))
      return o === undefined ? '' : o.strs[at]
    })
  }
  const out = numX((m) => {
    const o = m.obj.udts.get(id(m))
    return o === undefined ? nan : o.nums[at]
  })
  out.bool = f.bool
  out.ref = f.ref
  return out
}

/** Compiles head.path := x, and += and the others: a field of an object set.
 *  Of na, nothing is. */
export function assignField(c: Compiler, st: AssignS, head: string, path: string, sc: Scope): Act {
  let recv = c.name(c.headToken(st.t, head), sc)
  let name = path
  const i = path.lastIndexOf('.')
  if (i >= 0) {
    recv = fields(c, recv, path.slice(0, i), st.t)
    name = path.slice(i + 1)
  }
  const u = c.types.get(recv.ref.obj)
  if (u === undefined || recv.k !== kFloat || recv.ref.arr) bad(st.t, "Only the fields of the script's own types (type) can be assigned to")
  const f = u.fields.find((f) => f.name === name)
  if (f === undefined) bad(st.t, `${u.name} has no field ${name}`)
  const v = fit(f, c.value(st.x, sc), st.t)
  const id = recv.f
  const at = f.at
  if (f.str) {
    if (st.op !== ':=' && st.op !== '+=') bad(st.t, 'Text takes only := and +=')
    const add = st.op === '+='
    return (m) => {
      const s = v.s(m)
      const o = m.obj.udts.edit(id(m))
      if (o !== undefined) o.strs[at] = add ? m.fit(o.strs[at] + s) : s
    }
  }
  if (f.ref.arr && st.op !== ':=') bad(st.t, `${st.name} is an array: it can only be replaced by another array with :=`)
  const x = v.f
  if (st.op === ':=') {
    return (m) => {
      const n = x(m)
      const o = m.obj.udts.edit(id(m))
      if (o !== undefined) o.nums[at] = n
    }
  }
  const op = arith(st.op[0])!
  return (m) => {
    const n = x(m)
    const o = m.obj.udts.edit(id(m))
    if (o !== undefined) o.nums[at] = op(o.nums[at], n)
  }
}

/** Compiles u.new(…) and u.copy(p), or, of recv, an object of u, recv.copy(). */
export function udtCall(c: Compiler, u: Udt, name: string, recv: Cx | null, x: CallX, sc: Scope): Cx {
  if (name === 'new' && !recv) return udtNew(c, u, x, sc)
  if (name !== 'copy') bad(x.t, `Unknown function ${u.name}.${name}`)
  let a = c.args(x, recv ? [] : ['object'], sc)
  if (recv) a = [recv]
  need(x, a, ['object'], ['object'])
  const id = a[0].f
  c.s.objects = true
  c.s.udts = true
  return objX(u.name, (m) => {
    const o = m.obj.udts.get(id(m))
    return o === undefined ? nan : m.addInst({ t: o.t, nums: o.nums.slice(), strs: o.strs.slice() })
  })
}

function udtNew(c: Compiler, u: Udt, x: CallX, sc: Scope): Cx {
  if (!u.defined) bad(x.t, `Define the type ${u.name} before using it`)
  const a = c.args(x, u.fields.map((f) => f.name), sc)
  u.fields.forEach((f, i) => {
    a[i] = given(a[i]) ? fit(f, a[i], a[i].tok) : f.def
  })
  c.s.objects = true
  c.s.udts = true
  const nums = u.fields.flatMap((f, i) => (f.str ? [] : [a[i].f]))
  const strs = u.fields.flatMap((f, i) => (f.str ? [a[i].s] : []))
  return objX(u.name, (m) => {
    const n = new Array<number>(nums.length)
    const s = new Array<string>(strs.length)
    for (let i = 0; i < nums.length; i++) n[i] = nums[i](m)
    for (let i = 0; i < strs.length; i++) s[i] = strs[i](m)
    return m.addInst({ t: u, nums: n, strs: s })
  })
}

/** The script's method name to call on recv: of those of that name, the first
 *  whose first parameter takes recv, by the type the compiler followed it to
 *  be, else loosely, and which the call's arguments fit, so that a method
 *  fill(array<float> a, …) of four more parameters leaves a.fill(x) the
 *  built-in one. */
export function userMethod(c: Compiler, name: string, recv: Cx, x: CallX): FuncS | null {
  const all = c.methods.get(name)
  if (!all) return null
  for (const loose of [false, true]) {
    for (const f of all) if (takes(c, f.params[0].typ, recv, loose) && fitsArgs(f, x)) return f
  }
  return null
}

/** Whether a parameter of the type typ takes v: loosely, an array or an object
 *  the compiler did not follow the type of fits any. */
function takes(c: Compiler, typ: string, v: Cx, loose: boolean): boolean {
  let t: { ref: Ref; str: boolean }
  try {
    t = typeRef(c, typ, null)
  } catch (e) {
    if (e instanceof CompileError) return false
    throw e
  }
  const r = t.ref
  if (t.str || v.k === kStr) return t.str && v.k === kStr
  if (v.k !== kFloat || r.arr !== v.ref.arr || r.coll !== v.ref.coll) return false
  if (r.arr) {
    if (v.ref.elem === '') return loose
    return sameRef(elemRef(r), elemRef(v.ref)) // of numbers both, as int and float, or of one kind
  }
  if (r.obj === '') return v.ref.obj === ''
  if (v.ref.obj === '') return loose
  return r.obj === v.ref.obj
}

/** Whether the call x gives the method f, past its first parameter, no more
 *  arguments than it takes and those it has no default for. */
function fitsArgs(f: FuncS, x: CallX): boolean {
  const params = f.params.slice(1)
  if (x.args.length > params.length) return false
  const byPlace = x.args.filter((a) => a.name === '').length
  return params.every((p, i) => p.def !== null || i < byPlace || x.args.some((a) => a.name === p.t.text))
}

/** What input.enum lists: the fields of options, those of e for none, as their
 *  titles, a field with an empty one by its name; and where def is among them. */
export function enumInput(e: EnumT, options: number[] | null, def: number): { fields: number[]; labels: string[]; at: number } {
  const list = options ?? e.fields.map((_, i) => i)
  return { fields: list, labels: list.map((i) => e.titles[i] || e.fields[i]), at: Math.max(list.indexOf(def), 0) }
}

