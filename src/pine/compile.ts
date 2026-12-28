// Pine Script engine, a TypeScript port of OpenBar's work/pine.
// MIT License, Copyright (c) 2026 margbug01. See LICENSE-OpenBar.

// The compiler: a script's syntax tree to closures over the machine. A
// function of the script's own is compiled anew at each call of it, so that
// what it keeps, as a moving average in it, is that call's own.

import { arrayCall, forIn } from './array'
import type { AssignS, BinaryX, CallX, DeclS, Expr, ForS, FuncS, IfX, IndexX, Stmt, SwitchX } from './ast'
import './builtins'
import { mapCall, matrixCall } from './collections'
import {
  clone, given, isNaX, jumpBreak, jumpContinue, kFloat, kHline, kMissing, konstX, kPlot, kStr, kTuple, kVoid, located, missing,
  boolX, naRef, noMachine, noRef, numX, orRef, Program, runBlock, Scope, strX, textX, tupleX, variable,
  type Act, type Block, type Cx, type HistFn, type Machine, type NumFn, type Ref, type StrFn, type TupleFn, type Udt, type Variable,
} from './core'
import { enumParams } from './consts'
import { compileFill, foldTransp, isSkipped, preludeFuncs, v4Inputs } from './decl'
import { bad, CompileError, type Span } from './err'
import { tkIdent, type Token } from './lex'
import { nan, parseColor, truth } from './num'
import { drawingKinds, enumNum, objCall, objMethods, pointCall, rawArgs, type Argv } from './obj'
import { arith } from './ops'
import { parse } from './parse'
import { builtinFuncs, builtinVars } from './registry'
import { outerName, security } from './security'
import { assignField, declareEnum, declareType, defineType, enumValue, fields, typeRef, udtCall, userMethod, type EnumT } from './udt'

/** Arguments that change nothing here, which any call may be given. */
const harmlessArgs = new Set([
  'editable', 'tooltip', 'inline', 'group', 'confirm', 'display', 'trackprice', 'join', 'fillgaps', 'force_overlay', 'max_bars_back',
  'explicit_plot_zorder', 'dynamic_requests', 'behind_chart', 'scale', 'active', 'max_lines_count', 'max_labels_count', 'max_boxes_count',
  'max_polylines_count',
])
/** Those that are left out with a warning. */
const ignoredArgs = new Set(['show_last', 'calc_bars_count', 'timeframe', 'timeframe_gaps', 'histbase', 'textcolor', 'size', 'text', 'offset'])

/** Expressions one script may come to, its functions written out at each call. */
const maxWork = 600_000

export class Compiler {
  s: Program
  funcs = new Map<string, FuncS>()
  /** by name, of each type they are of */
  methods = new Map<string, FuncS[]>()
  types = new Map<string, Udt>()
  enums = new Map<string, EnumT>()
  /** the variables that hold arrays or objects, which live on with them */
  held: Variable[] = []
  global = new Scope(null)
  /** functions being inlined */
  depth = 0
  /** blocks of if, for, switch and functions the code is in */
  local = 0
  /** loops the code is in */
  loops = 0
  /** and and or skip their right side when the left decides, as in version 6 */
  lazy: boolean
  hint = ''
  version: number
  /** the scope around request.security, for its expression's compiler */
  outer: Scope | null = null
  preRun: Act[] = []
  inOuter = new Set<string>()
  /** the compiler of the script around request.security's expression */
  up: Compiler | null = null
  /** expressions compiled so far, shared with request.security's compilers */
  work = { n: 0 }
  /** functions of the engine's own prelude, whose places are not the script's */
  prelude = new Set<FuncS>()
  private foreign = 0
  private assigned: Set<string> | null = null

  constructor(s: Program) {
    this.s = s
    this.version = s.version
    this.lazy = s.version >= 6
  }

  // ---- slots

  slot(lookback: number, carry: boolean): number {
    this.s.slots.push({ lookback, carry, varip: false })
    return this.s.slots.length - 1
  }

  previousSlot(): number {
    return this.slot(1, false)
  }

  newLocal(carry: boolean): number {
    return carry ? this.slot(1, true) : this.slot(0, false)
  }

  newStr(): number {
    return this.s.nstr++
  }

  requireHistory(slot: number, off: Cx) {
    const k = off.konst && off.kv >= 0 && off.kv < 1e9 ? Math.trunc(off.kv) : -1
    const prev = this.s.slots[slot].lookback
    if (prev >= 0 && (k < 0 || k > prev)) this.s.slots[slot].lookback = k
  }

  warn(t: Span, msg: string) {
    if (this.s.warnings.some((w) => w.message === msg)) return
    this.s.warnings.push(new CompileError(t, msg))
  }

  // ---- statements

  block(body: Stmt[], sc: Scope): Block {
    const out: Block = { fs: [], at: [] }
    for (const st of body) {
      const f = this.stmt(st, sc)
      if (f) {
        out.fs.push(f)
        out.at.push(this.place(st.k === 'expr' ? leftmost(st.x) : st.t.start))
      }
    }
    return out
  }

  private place(start: number): number {
    return this.foreign > 0 ? -1 : start
  }

  /** Compiles a block whose last statement, an expression, is its value;
   *  without one it is na. */
  blockValue(body: Stmt[], sc: Scope): { b: Block; v: Cx } {
    const last = body.at(-1)
    if (last === undefined || last.k !== 'expr') return { b: this.block(body, sc), v: naRef }
    const b = this.block(body.slice(0, -1), sc)
    const v = this.value(last.x, sc)
    if (v.k === kVoid) {
      // a call that gives nothing, as a.push(x): run for what it does
      if (v.f) {
        b.fs.push(v.f)
        b.at.push(this.place(leftmost(last.x)))
      }
      return { b, v: naRef }
    }
    if (last.x.k === 'call' && !v.konst) return { b, v: placed(v, this.place(leftmost(last.x))) }
    return { b, v }
  }

  /** Compiles what a block ends with: an expression, or a tuple. */
  value(x: Expr, sc: Scope): Cx {
    if (x.k !== 'tuple') return this.expr(x, sc)
    const parts = x.xs.map((e) => {
      const v = this.expr(e, sc)
      if (v.k !== kFloat) bad(e.t, '[ ] can hold numbers only')
      return v
    })
    const fs = parts.map((p) => p.f)
    const n = fs.length
    const row = new Array<number>(n).fill(nan) // read before the next run of this place
    const out = tupleX(n, (m) => {
      for (let i = 0; i < n; i++) row[i] = fs[i](m)
      return row
    })
    out.refs = parts.map((p) => p.ref)
    out.bools = parts.map((p) => p.bool)
    out.past = parts.every((p) => p.past)
    out.tok = x.t
    return out
  }

  stmt(st: Stmt, sc: Scope): Act | null {
    switch (st.k) {
      case 'func':
        if (this.local > 0 || this.depth > 0) bad(st.t, 'Functions can only be defined at the top level')
        return null
      case 'enum':
        if (this.local > 0 || this.depth > 0) bad(st.t, 'An enum can only be defined at the top level')
        return null
      case 'type':
        if (this.local > 0 || this.depth > 0) bad(st.t, 'A type can only be defined at the top level')
        defineType(this, st, sc)
        return null
      case 'expr': {
        const v = this.expr(st.x, sc)
        this.directPlot(st.x, v)
        if (v.k === kStr) return v.s as unknown as Act
        if (v.k === kTuple) return v.tu as unknown as Act
        return v.konst ? null : (v.f as unknown as Act)
      }
      case 'decl':
        return this.decl(st, sc)
      case 'tupleDecl': {
        const v = this.value(st.x, sc)
        if (v.k !== kTuple) bad(st.t, 'The right side does not give several values, as in [a, b]')
        if (v.n !== st.names.length) bad(st.t, `The right side has ${v.n} values, the left side ${st.names.length} variables`)
        const slots = st.names.map((name, i) => {
          if (name.text === '_') return -1
          if (sc.vars.has(name.text)) bad(name, `${name.text} is already declared: use := to change its value`)
          const slot = this.newLocal(false)
          const vr = variable(kFloat, slot, name, { ref: v.refs[i] ?? noRef, bool: v.bools[i] === true })
          sc.vars.set(name.text, vr)
          if (vr.ref !== noRef) this.held.push(vr)
          return slot
        })
        const tu = v.tu
        return (m) => {
          const vals = tu(m)
          for (let i = 0; i < slots.length; i++) if (slots[i] >= 0) m.regs[slots[i]] = vals[i]
        }
      }
      case 'assign':
        return this.assign(st, sc)
      case 'for':
        return this.forStmt(st, sc)
      case 'forIn':
        return forIn(this, st, sc)
      case 'while': {
        const cond = this.expr(st.cond, sc)
        if (cond.k !== kFloat) bad(st.t, "while's condition must be true or false")
        const { body, cost } = this.loopBody(st.body, new Scope(sc))
        const test = cond.f
        return (m) => {
          for (let n = 0; truth(test(m)); n++) {
            m.loop(n, cost)
            runBlock(m, body)
            if (m.jump === jumpBreak) {
              m.jump = 0
              break
            }
            m.jump = 0
          }
        }
      }
      case 'break':
      case 'continue': {
        if (this.loops === 0) bad(st.t, `${st.t.text} can only be used in a loop`)
        const j = st.k === 'break' ? jumpBreak : jumpContinue
        return (m) => {
          m.jump = j
        }
      }
    }
  }

  /** Compiles a loop's body, and tells what a turn of it costs, about. */
  loopBody(stmts: Stmt[], sc: Scope): { body: Block; cost: number } {
    const before = this.work.n
    this.local++
    this.loops++
    const body = this.block(stmts, sc)
    this.local--
    this.loops--
    return { body, cost: 1 + this.work.n - before }
  }

  /** A direct plot statement runs on every bar, even when its value is na. */
  private directPlot(x: Expr, v: Cx) {
    if (x.k === 'call' && x.fn === 'plot' && v.k === kPlot && !this.s.plots[v.id].dynamic) this.s.uniformPlots[v.id] = true
  }

  /** Declares a variable at the top level, for request.security. */
  declare(st: DeclS): Act {
    return this.decl(st, this.global)
  }

  private decl(st: DeclS, sc: Scope): Act {
    if (st.name === '_') sc.vars.delete('_') // _ = f(): run for what it does, as often as written
    if (sc.vars.has(st.name)) bad(st.t, `${st.name} is already declared: use := to change its value`)
    this.hint = st.name
    let v = this.value(st.x, sc)
    this.hint = ''
    if (st.typ !== '') {
      const { ref, str } = typeRef(this, st.typ, st.t)
      if (str && isNaX(v)) v = strX('')
      else if (ref.arr && !v.ref.arr && !isNaX(v)) bad(st.t, `${st.name} is an array: the right side must be an array too`)
      else if (v.k === kFloat) {
        v = clone(v)
        v.ref = orRef(ref, v.ref)
        v.bool = st.typ === 'bool'
      }
    }
    let konst: Cx | null = null
    let init: Expr | null = null
    if (sc === this.global && !this.reassigned(st.name)) {
      if (st.mode === '') init = st.x
      if (v.konst && (v.k === kFloat || v.k === kStr)) konst = v
    }
    const varip = st.mode === 'varip'
    switch (v.k) {
      case kTuple:
        bad(st.t, 'The right side gives several values: write [a, b] = …')
        break
      case kVoid:
      case kMissing:
        bad(st.t, 'The right side gives no value')
        break
      case kPlot:
      case kHline: // p = plot(…), for fill: the name stands for the plot
        this.directPlot(st.x, v)
        sc.vars.set(st.name, variable(v.k, v.id, st.t))
        return v.f as unknown as Act
      case kStr: {
        const slot = this.newStr()
        sc.vars.set(st.name, variable(kStr, slot, st.t, { simple: v.simple && st.mode === '', konst, init }))
        const s = v.s
        if (st.mode === '') {
          return (m) => {
            m.str[slot] = s(m)
          }
        }
        const done = this.newLocal(true)
        if (varip) {
          this.s.varipStrs.push(slot)
          this.s.slots[done].varip = true
        }
        return (m) => {
          if (m.regs[done] !== 1) {
            m.regs[done] = 1
            m.str[slot] = s(m)
          }
        }
      }
    }
    const slot = this.newLocal(st.mode !== '')
    const vr = variable(kFloat, slot, st.t, {
      simple: v.simple && st.mode === '',
      ref: v.ref,
      bool: v.bool,
      konst,
      inputSrc: st.mode === '' ? v.inputSrc : -1,
      init,
    })
    sc.vars.set(st.name, vr)
    if (st.mode !== '' || vr.ref !== noRef) this.held.push(vr)
    const f = v.f
    if (st.mode === '') {
      return (m) => {
        m.regs[slot] = f(m)
      }
    }
    const done = this.newLocal(true)
    if (varip) {
      if (vr.ref.arr || vr.ref.obj !== '') {
        this.warn(st.t, `${st.name}: varip arrays and objects are kept as var ones, put back at every tick of the newest bar`)
      } else {
        this.s.slots[slot].varip = true
        this.s.slots[done].varip = true
      }
    }
    return (m) => {
      if (m.regs[done] !== 1) {
        m.regs[done] = 1
        m.regs[slot] = f(m)
      }
    }
  }

  private assign(st: AssignS, sc: Scope): Act {
    const vr = sc.find(st.name)
    const dot = st.name.indexOf('.')
    if (vr === null && dot >= 0 && sc.find(st.name.slice(0, dot)) !== null) {
      return assignField(this, st, st.name.slice(0, dot), st.name.slice(dot + 1), sc)
    }
    if (vr === null) {
      if (st.name in builtinVars) bad(st.t, `${st.name} is built in and cannot be changed`)
      bad(st.t, `${st.name} is not declared yet: use = the first time`)
    }
    if (vr.k === kPlot || vr.k === kHline) bad(st.t, `${st.name} is a plot or an hline and cannot be changed`)
    let v = this.value(st.x, sc)
    vr.simple = false
    const slot = vr.slot
    if (vr.k === kStr) {
      if (v.k !== kStr) {
        if (!isNaX(v)) bad(st.t, `${st.name} is text and cannot become a number`)
        v = strX('')
      }
      const s = v.s
      if (st.op === ':=') {
        return (m) => {
          m.str[slot] = s(m)
        }
      }
      if (st.op !== '+=') bad(st.t, 'Text takes only := and +=')
      return (m) => {
        const add = s(m)
        m.str[slot] = m.fit(m.str[slot] + add)
      }
    }
    if (v.k !== kFloat) bad(st.t, `${st.name} is a number: the right side must be a number too`)
    if ((vr.ref.arr !== v.ref.arr && !isNaX(v)) || (vr.ref.arr && st.op !== ':=')) {
      if (vr.ref.arr) bad(st.t, `${st.name} is an array: it can only be replaced by another array with :=`)
      bad(st.t, `${st.name} is a number and cannot become an array`)
    }
    if (v.ref !== noRef) {
      vr.ref = orRef(vr.ref, v.ref)
      if (!this.held.includes(vr)) this.held.push(vr)
    }
    const f = v.f
    if (st.op === ':=') {
      return (m) => {
        m.regs[slot] = f(m)
      }
    }
    if (st.op === '+=') {
      return (m) => {
        const add = f(m)
        m.regs[slot] += add
      }
    }
    const op = arith(st.op[0])!
    return (m) => {
      const b = f(m)
      m.regs[slot] = op(m.regs[slot], b)
    }
  }

  private forStmt(st: ForS, sc: Scope): Act {
    const from = this.expr(st.from, sc)
    const to = this.expr(st.to, sc)
    const by = st.by ? this.expr(st.by, sc) : null
    if (from.k !== kFloat || to.k !== kFloat || (by && by.k !== kFloat)) bad(st.t, "for's start and end must be numbers")
    const inner = new Scope(sc)
    const slot = this.newLocal(false)
    inner.vars.set(st.v, variable(kFloat, slot, st.t))
    const { body, cost } = this.loopBody(st.body, inner)
    const a = from.f
    const b = to.f
    const c = by ? by.f : null
    return (m) => {
      const lo = a(m)
      const hi = b(m)
      if (lo !== lo || hi !== hi) return
      let step = c === null ? 1 : Math.abs(c(m))
      if (step === 0 || step !== step) return
      if (hi < lo) step = -step
      const { regs } = m
      let n = 0
      for (let v = lo; step > 0 ? v <= hi : v >= hi; v += step) {
        m.loop(n++, cost)
        regs[slot] = v
        runBlock(m, body)
        if (m.jump === jumpBreak) {
          m.jump = 0
          break
        }
        m.jump = 0
      }
    }
  }

  // ---- expressions

  /** Compiles an expression that gives one value. */
  expr(x: Expr, sc: Scope): Cx {
    if (++this.work.n > maxWork) bad(x.t, 'The script is too large: its functions, written out at every call of them, come to too much code')
    const v = this.expr1(x, sc)
    if (v.tok !== null) return v
    if (v === naRef || v === missing) {
      const k = clone(v)
      k.tok = x.t
      return k
    }
    v.tok = x.t
    return v
  }

  private expr1(x: Expr, sc: Scope): Cx {
    switch (x.k) {
      case 'num':
        return konstX(x.t.num)
      case 'str':
        return strX(x.t.text)
      case 'color': {
        const v = konstX(parseColor(x.t.text))
        v.lit = 'color'
        return v
      }
      case 'bool': {
        const v = konstX(x.v ? 1 : 0)
        v.lit = 'bool'
        return boolX(v)
      }
      case 'na':
        return konstX(nan)
      case 'name':
        return this.name(x.t, sc)
      case 'call':
        return this.call(x, sc)
      case 'index':
        return this.index(x, sc)
      case 'unary': {
        const v = this.expr(x.x, sc)
        if (v.k !== kFloat) bad(x.t, `${x.op} works on numbers only`)
        const f = v.f
        if (x.op === '+') {
          const out = v.konst ? konstX(v.kv) : numX(f)
          out.simple = v.simple
          return out
        }
        const out =
          x.op === '-'
            ? numX((m) => -f(m))
            : numX((m) => {
                const a = f(m)
                return a !== a ? nan : a === 0 ? 1 : 0
              })
        out.simple = v.simple
        const res = v.konst ? konstX(out.f(noMachine)) : out
        return x.op === '-' ? res : boolX(res)
      }
      case 'binary':
        return this.binary(x, sc)
      case 'ternary': {
        const cond = this.expr(x.c, sc)
        if (cond.k !== kFloat) bad(x.t, 'The condition before ? must be true or false')
        const [a, b] = unify(this.expr(x.a, sc), this.expr(x.b, sc), x.t)
        const simple = cond.simple && a.simple && b.simple
        const c = cond.f
        if (a.k === kStr) {
          const s = a.s
          const t = b.s
          return textX((m) => (truth(c(m)) ? s(m) : t(m)), simple)
        }
        const f = a.f
        const g = b.f
        const out = numX((m) => {
          const v = c(m)
          return v !== 0 && v === v ? f(m) : g(m)
        })
        out.simple = simple
        out.bool = bothBool(a, b)
        out.ref = orRef(a.ref, b.ref)
        return out
      }
      case 'tuple':
        return bad(x.t, '[a, b] can only be the last line of a function, as what it returns')
      case 'if':
        return this.ifExpr(x, sc)
      case 'switch':
        return this.switchExpr(x, sc)
      case 'field':
        return fields(this, this.expr(x.x, sc), x.name, x.t)
    }
  }

  private binary(x: BinaryX, sc: Scope): Cx {
    // A long a + b + c… nests to the left: its parts are taken in turn.
    const chain: BinaryX[] = []
    let first: Expr = x
    while (first.k === 'binary') {
      chain.push(first)
      first = first.l
    }
    let v = this.expr(first, sc)
    for (let i = chain.length - 1; i >= 0; i--) {
      const b = chain[i]
      v = this.binaryOf(b, v, this.expr(b.r, sc))
      v.tok = b.t
    }
    return v
  }

  private binaryOf(x: BinaryX, l: Cx, r: Cx): Cx {
    const { op } = x
    let out: Cx
    if (l.k === kStr || r.k === kStr) {
      if (l.k !== r.k) {
        // na is the text that is na
        if (l.k === kStr && isNaX(r) && (op === '==' || op === '!=')) r = strX('')
        else if (r.k === kStr && isNaX(l) && (op === '==' || op === '!=')) l = strX('')
        else bad(x.t, `Text and numbers cannot be combined with ${op}: turn the number into text with str.tostring() first`)
      }
      const a = l.s
      const b = r.s
      if (op === '+') out = l.konst && r.konst ? strX(l.ks + r.ks) : textX((m) => m.fit(a(m) + b(m)))
      else if (op === '==') out = numX((m) => (a(m) === b(m) ? 1 : 0))
      else if (op === '!=') out = numX((m) => (a(m) !== b(m) ? 1 : 0))
      else bad(x.t, `Text does not work with ${op}`)
    } else {
      if (l.k !== kFloat || r.k !== kFloat) bad(x.t, `Both sides of ${op} must be numbers`)
      const f = numeric(op, l, r, this.lazy)
      if (f === null) bad(x.t, `Unknown operator ${op}`)
      out = numX(f)
    }
    out.simple = l.simple && r.simple
    if (l.konst && r.konst && !out.konst) out = konstX(out.f(noMachine))
    return boolOps.has(op) ? boolX(out) : out
  }

  private ifExpr(x: IfX, sc: Scope): Cx {
    this.local++
    const tests: NumFn[] = []
    const blocks: Block[] = []
    const vals: Cx[] = []
    x.conds.forEach((ce, i) => {
      const cond = this.expr(ce, sc)
      if (cond.k !== kFloat) bad(ce.t, "if's condition must be true or false")
      const { b, v } = this.blockValue(x.blocks[i], new Scope(sc))
      tests.push(cond.f)
      blocks.push(b)
      vals.push(v)
    })
    const els = x.els ? this.blockValue(x.els, new Scope(sc)) : { b: { fs: [], at: [] }, v: naRef }
    this.local--
    const n = tests.length
    const pick =
      n === 1
        ? (m: Machine) => (truth(tests[0](m)) ? 0 : 1)
        : (m: Machine) => {
            for (let i = 0; i < n; i++) if (truth(tests[i](m))) return i
            return n
          }
    return branches(x.t, pick, [...blocks, els.b], [...vals, els.v], n === 1 ? tests[0] : null)
  }

  private switchExpr(x: SwitchX, sc: Scope): Cx {
    const subject = x.subject ? this.expr(x.subject, sc) : null
    if (subject && subject.k !== kFloat && subject.k !== kStr) bad(x.t, 'switch works on numbers and text')
    this.local++
    const conds: Cx[] = []
    const blocks: Block[] = []
    const vals: Cx[] = []
    let els: { b: Block; v: Cx } = { b: { fs: [], at: [] }, v: naRef }
    for (const cs of x.cases) {
      const body = this.blockValue(cs.body, new Scope(sc))
      if (cs.match === null) {
        els = body
        continue
      }
      const mt = this.expr(cs.match, sc)
      if (mt.k !== (subject ? subject.k : kFloat)) bad(cs.match.t, 'This case is not of the same kind as the value switched on')
      conds.push(mt)
      blocks.push(body.b)
      vals.push(body.v)
    }
    this.local--
    const n = conds.length
    let pick: (m: Machine) => number
    if (subject && subject.k === kStr) {
      const tests = conds.map((c) => c.s)
      const on = subject.s
      pick = (m) => {
        const v = on(m)
        for (let i = 0; i < n; i++) if (v === tests[i](m)) return i
        return n
      }
    } else {
      const tests = conds.map((c) => c.f)
      const on = subject ? subject.f : null
      pick = (m) => {
        if (on === null) {
          for (let i = 0; i < n; i++) if (truth(tests[i](m))) return i
          return n
        }
        const v = on(m)
        for (let i = 0; i < n; i++) if (v === tests[i](m)) return i
        return n
      }
    }
    return branches(x.t, pick, [...blocks, els.b], [...vals, els.v])
  }

  /** Compiles x[k], x's value k bars back. */
  private index(x: IndexX, sc: Scope): Cx {
    const base = this.expr(x.x, sc)
    const off = this.expr(x.off, sc)
    if (off.k !== kFloat) bad(x.t, 'What is in [ ] must be a number')
    if (base.k !== kFloat) bad(x.t, 'Only numbers have past values [ ]')
    if (off.konst && off.kv < 0) bad(x.t, 'A look back cannot be negative')
    if (base.histSlot > 0) this.requireHistory(base.histSlot - 1, off)
    let hist = base.hist
    if (base.konst) {
      // a constant was the same on every bar before
      const kv = base.kv
      hist = (m, k) => (k > m.i ? nan : kv)
    }
    const o = off.f
    let out: Cx
    if (hist === null) {
      // kept as it is worked out
      const buf = this.newLocal(false)
      if (base.ref.arr) this.s.arrHistSlots.push(buf)
      else if (base.ref !== noRef) this.s.objHistSlots.push(buf)
      this.requireHistory(buf, off)
      const evaluate = base.f
      out = numX((m) => {
        const k = o(m)
        if (k !== k || k < 0) return nan
        m.regs[buf] = evaluate(m)
        return k > m.i ? nan : m.history(buf, Math.trunc(k))
      })
    } else if (off.konst && off.kv >= 1 && base.histSlot > 0) {
      const slot = base.histSlot - 1
      const k = Math.trunc(off.kv)
      out = numX((m) => (k > m.i ? nan : m.buf[slot][(m.i - k) & m.masks[slot]]))
    } else if (off.konst && off.kv >= 0) {
      const back = hist
      const k = Math.trunc(off.kv)
      out = numX((m) => back(m, k))
    } else {
      const back = hist
      out = numX((m) => {
        const k = o(m)
        return k !== k || k < 0 ? nan : back(m, Math.trunc(k))
      })
    }
    out.ref = base.ref
    out.bool = base.bool
    out.past = off.konst && off.kv >= 1 && Number.isFinite(off.kv)
    return out
  }

  /** The part of the token t that is its first name. */
  headToken(t: Token, head: string): Token {
    return { kind: tkIdent, text: head, num: 0, start: t.start, end: t.start + head.length }
  }

  name(t: Token, sc: Scope): Cx {
    const v = sc.find(t.text)
    if (v !== null) {
      if (v.konst !== null) {
        const k = clone(v.konst)
        k.tok = t
        return k
      }
      const slot = v.slot
      if (v.k === kStr) return textX((m) => m.str[slot], v.simple)
      const out = numX((m) => m.regs[slot])
      if (v.k === kPlot || v.k === kHline) {
        out.k = v.k
        out.f = () => nan
        out.id = slot
        return out
      }
      out.simple = v.simple
      out.ref = v.ref
      out.bool = v.bool
      out.histSlot = slot + 1
      out.hist = bufHist(slot)
      return out
    }
    const o = outerName(this, t)
    if (o !== null) return o
    if (t.text in builtinVars) {
      if (t.text === 'last_bar_index' || t.text === 'last_bar_time') this.s.globalTail = true
      else if (t.text === 'barstate.islastconfirmedhistory') this.s.lastHistory = true
      const b = builtinVars[t.text](this)
      return boolNames.test(t.text) ? boolX(b) : b
    }
    if (this.version < 5 && 'ta.' + t.text in builtinVars) return builtinVars['ta.' + t.text](this) // version 4's names
    if (this.funcs.has(t.text)) bad(t, `${t.text} is a function: call it with ( )`)
    const dot = t.text.indexOf('.')
    if (dot >= 0) {
      const head = t.text.slice(0, dot)
      const path = t.text.slice(dot + 1)
      if (sc.find(head) !== null) return fields(this, this.name(this.headToken(t, head), sc), path, t) // p.price
      const e = this.enums.get(head)
      if (e) return enumValue(e, path, t) // tz.utc
      if (isSkipped(t.text)) return konstX(nan) // a constant of what is left out
    }
    return bad(t, `Unknown name ${t.text}`)
  }

  /** Whether the script assigns name again anywhere, with := or += and the
   *  like: read off its text, a match in a comment or of a field of the same
   *  name only keeping a global from being a constant. */
  reassigned(name: string): boolean {
    if (this.assigned === null) {
      this.assigned = new Set()
      for (const m of this.s.src.matchAll(/([A-Za-z_][A-Za-z_0-9]*)\s*(?::=|\+=|-=|\*=|\/=|%=)/g)) this.assigned.add(m[1])
    }
    return this.assigned.has(name)
  }

  /** Compiles the method name of recv: a.push(x) is array.push(a, x),
   *  l.delete() is line.delete(l), p.update() one of the script's own, and
   *  p.ln.delete() line.delete(p.ln). */
  method(recv: Cx, name: string, x: CallX, sc: Scope): Cx {
    const dot = name.lastIndexOf('.')
    if (dot >= 0) {
      recv = fields(this, recv, name.slice(0, dot), x.t)
      name = name.slice(dot + 1)
    }
    const f = userMethod(this, name, recv, x)
    if (f) return this.inline(f, x, sc, recv)
    const kind = objMethods[recv.ref.obj]
    if (this.methods.has(name) && !(kind && name in kind)) {
      const known = recv.k !== kFloat || recv.ref.arr ? recv.k !== kFloat : kind !== undefined
      if (known) bad(x.t, `The arguments given to the method ${name} do not match its definition`)
    }
    if (recv.k !== kFloat) bad(x.t, `${recv.k === kStr ? 'Text' : 'This value'} has no method ${name}`)
    const u = this.types.get(recv.ref.obj)
    if (u) return udtCall(this, u, name, recv, x, sc)
    if (recv.ref.arr) {
      if (recv.ref.coll === 'map') return asked(name, mapCall(this, name, recv, x, sc))
      if (recv.ref.coll === 'matrix') return matrixCall(this, name, recv, x, sc)
      return asked(name, arrayCall(this, name, recv, x, sc))
    }
    const raw = rawArgs(this, x, sc)
    // recv is worked out once, before the method: it is read twice when its
    // kind shows only as it runs, and keep.shift() must shift once.
    const slot = this.newLocal(false)
    const evaluate = recv.f
    const once = clone(recv)
    once.f = (m) => m.regs[slot]
    once.hist = null
    once.konst = false
    const out =
      recv.ref.obj === 'chart.point' ? pointCall(this, name, [argv(once), ...raw], x.t) : objCall(this, recv.ref.obj, name, once, raw, x.t)
    if (out.konst) return out
    const { s, f: g } = out
    if (s) {
      out.s = (m) => {
        m.regs[slot] = evaluate(m)
        return s(m)
      }
    }
    if (g) {
      out.f = (m) => {
        m.regs[slot] = evaluate(m)
        return g(m)
      }
    }
    return out
  }

  /** Compiles a call of one of the script's functions, or a built-in one. */
  private call(x: CallX, sc: Scope): Cx {
    if (x.recv) return this.method(this.expr(x.recv, sc), x.fn, x, sc) // lines.shift().delete()
    const own = this.funcs.get(x.fn)
    if (own) return this.inline(own, x, sc, null)
    if (x.fn === 'request.security' || x.fn === 'request.security_lower_tf' || (x.fn === 'security' && this.version < 5)) {
      return security(this, x, sc)
    }
    const dot = x.fn.indexOf('.')
    const dotted = dot >= 0
    const ns = dotted ? x.fn.slice(0, dot) : x.fn
    const name = dotted ? x.fn.slice(dot + 1) : ''
    if (dotted && (sc.find(ns) !== null || (this.outer !== null && this.outer.find(ns) !== null)) && !shadowedCall(ns, name, x)) {
      return this.method(this.name(this.headToken(x.t, ns), sc), name, x, sc) // a.push(x), l.delete()
    }
    if (dotted && !(x.fn in builtinFuncs)) {
      for (let i = x.fn.lastIndexOf('.'); i > ns.length; i = x.fn.lastIndexOf('.', i - 1)) {
        const b = builtinVars[x.fn.slice(0, i)]
        if (b) return this.method(b(this), x.fn.slice(i + 1), x, sc)
      }
    }
    const u = this.types.get(ns)
    if (u && dotted) return udtCall(this, u, name, null, x, sc) // pivot.new(…)
    if (drawingKinds.includes(x.fn) || x.fn === 'chart.point') {
      // line(na), chart.point(na): a cast
      const raw = rawArgs(this, x, sc)
      if (raw.length !== 1 || raw[0].v.k !== kFloat) bad(x.t, `${x.fn}(…) takes one argument, as in ${x.fn}(na)`)
      const v = clone(raw[0].v)
      v.ref = { ...noRef, obj: x.fn }
      return v
    }
    switch (ns) {
      case 'label':
      case 'line':
      case 'box':
      case 'linefill':
      case 'polyline':
      case 'table':
        return objCall(this, ns, name, null, rawArgs(this, x, sc), x.t)
      case 'chart':
        if (name.startsWith('point.')) return pointCall(this, name.slice(6), rawArgs(this, x, sc), x.t)
        bad(x.t, `${x.fn} is not supported`)
        break
      case 'fill':
        if (!dotted) {
          this.topLevel(x)
          return compileFill(this, x, sc)
        }
        break
      case 'request':
        bad(x.t, `${x.fn} is not supported`)
        break
      case 'array':
        return asked(name, arrayCall(this, name, null, x, sc))
      case 'map':
        return asked(name, mapCall(this, name, null, x, sc))
      case 'matrix':
        return matrixCall(this, name, null, x, sc)
    }
    let b = builtinFuncs[x.fn]
    if (!b && this.version < 5) {
      if (x.fn === 'max' || x.fn === 'min') b = builtinFuncs['math.' + x.fn] // of the numbers given: ta.max came with version 5
      for (const pre of ['ta.', 'math.', 'input.', 'str.']) b ??= builtinFuncs[pre + x.fn]
      b ??= builtinFuncs[v4Inputs[x.fn] ?? '']
    }
    if (!b) {
      if (x.fn === 'library') bad(x.t, 'This is a library script: only indicators and strategies run')
      if (x.fn === 'max_bars_back') return naRef
      bad(x.t, `Unknown function ${x.fn}`)
    }
    const args = this.args(x, b.params, sc)
    b.params.forEach((p, i) => {
      if (enumParams.has(p)) args[i] = enumNum(args[i]) // plotshape(style = shape.circle): the shape's number
    })
    if (b.global) this.topLevel(x)
    const v = b.compile(this, args, x)
    if (boolNames.test(x.fn) || (sameKind.has(x.fn) && args[x.fn === 'ta.valuewhen' || x.fn === 'valuewhen' ? 1 : 0]?.bool)) boolX(v)
    if (!b.pure) return v
    const all = args.filter(given)
    v.simple = all.every((a) => a.simple)
    if (v.k === kFloat && v.f && all.every((a) => a.konst)) {
      const k = konstX(v.f(noMachine))
      k.bool = v.bool
      k.lit = v.lit // input(color.new(#ff5b00, 80)) is a color input
      return k
    }
    return v
  }

  private topLevel(x: CallX) {
    if (this.local > 0 || this.depth > 0) bad(x.t, `${x.fn} can only be used at the top level, not inside if, for or a function`)
  }

  /** Lines up a call's arguments with params, by place, then by name. */
  args(x: CallX, params: string[], sc: Scope): Cx[] {
    const out = new Array<Cx>(params.length).fill(missing)
    let named = false
    let transp = missing
    x.args.forEach((a, i) => {
      let at = i
      if (a.name !== '') {
        named = true
        at = params.lastIndexOf(a.name)
        if (at < 0) {
          if (a.name === 'transp') {
            transp = this.expr(a.x, sc)
            return
          }
          if (harmlessArgs.has(a.name)) return
          if (ignoredArgs.has(a.name)) {
            if (a.name !== 'timeframe_gaps') this.ignored(x, a.name, a.x)
            return
          }
          bad(a.t, `${x.fn} has no argument named ${a.name}`)
        }
        if (out[at] !== missing) bad(a.t, `${x.fn} is given the argument ${a.name} twice`)
      } else if (named) {
        bad(a.t, 'Arguments without a name cannot follow named ones')
      }
      if (at >= params.length) {
        if (!params.at(-1)?.endsWith('…')) bad(a.t, `${x.fn} takes at most ${params.length} arguments`)
        params = [...params, params[params.length - 1]]
        out.push(missing)
      }
      if (a.x.k === 'tuple' && params[at] === 'options') {
        // read as it is written, by the input
        const v = clone(missing)
        v.k = kVoid
        v.tok = a.x.t
        out[at] = v
        return
      }
      const h = this.hint
      if (at > 0) this.hint = ''
      let v = this.expr(a.x, sc)
      this.hint = h
      if (v.tok !== a.x.t) {
        v = clone(v)
        v.tok = a.x.t
      }
      out[at] = v
    })
    foldTransp(params, out, transp)
    return out
  }

  /** Says that an argument that would change something is left out. */
  private ignored(x: CallX, name: string, v: Expr) {
    if (name === 'timeframe') {
      if (v.k === 'str' && v.t.text === '') return // the chart's
      bad(v.t, `${x.fn}'s timeframe is not supported: the script runs on the chart's interval. Use request.security for another one`)
    }
    this.warn(v.t, `${x.fn}'s argument ${name} is ignored`)
  }

  /** Compiles a call of the script's own function f where it is called. A
   *  method's is called on recv, its first parameter. */
  inline(f: FuncS, x: CallX, sc: Scope, recv: Cx | null): Cx {
    if (this.depth > 24) bad(x.t, `The function ${f.name} calls itself: recursion is not supported`)
    const params = f.params.map((p) => p.t.text)
    const args = recv ? [recv, ...this.args(x, params.slice(1), sc)] : this.args(x, params, sc)
    const inner = new Scope(this.global)
    const nums: { f: NumFn; slot: number }[] = []
    const strs: { s: StrFn; slot: number }[] = []
    args.forEach((a, i) => {
      const p = f.params[i]
      if (!given(a)) {
        if (p.def === null) bad(x.t, `Calling ${f.name} without its argument ${params[i]}`)
        a = this.expr(p.def, this.global)
      }
      if (p.typ !== '') {
        // pivot p = na: p is a pivot
        const { ref, str } = typeRef(this, p.typ, p.t)
        if (str && isNaX(a)) {
          a = strX('')
        } else if (a.k === kFloat && ref !== noRef) {
          a = clone(a)
          a.ref = orRef(ref, a.ref)
        }
        if (a.k === kFloat && a.bool !== (p.typ === 'bool')) {
          a = clone(a)
          a.bool = p.typ === 'bool'
        }
      }
      // A constant given, as tf in levels('D'), is that constant in the body
      // but where the body assigns it again.
      const konst = a.konst && !this.reassigned(params[i]) ? a : null
      if (a.k === kStr) {
        const slot = this.newStr()
        if (!konst) strs.push({ s: a.s, slot })
        inner.vars.set(params[i], variable(kStr, slot, p.t, { simple: a.simple, konst }))
      } else if (a.k === kFloat) {
        const slot = this.newLocal(false)
        if (!konst) nums.push({ f: a.f, slot })
        const vr = variable(kFloat, slot, p.t, { simple: a.simple, ref: a.ref, bool: a.bool, konst })
        inner.vars.set(params[i], vr)
        if (vr.ref !== noRef) this.held.push(vr)
      } else {
        bad(a.tok ?? x.t, 'This argument must be a number or text')
      }
    })
    const own = !this.prelude.has(f)
    const loops = this.loops
    this.depth++
    this.local++
    this.loops = 0
    if (!own) this.foreign++
    let body: { b: Block; v: Cx }
    try {
      body = this.blockValue(f.body, inner)
    } catch (e) {
      if (own || !(e instanceof CompileError)) throw e
      throw new CompileError(x.t, e.message)
    } finally {
      this.depth--
      this.local--
      this.loops = loops
      if (!own) this.foreign--
    }
    const { b, v } = body
    const setup = binder(nums, strs, b)
    let out: Cx
    if (v.k === kStr) {
      const s = v.s
      out = textX((m) => {
        setup(m)
        return s(m)
      })
    } else if (v.k === kTuple) {
      const tu = v.tu
      out = tupleX(v.n, (m) => {
        setup(m)
        return tu(m)
      })
      out.refs = v.refs
      out.bools = v.bools
    } else {
      const g = v.f
      out = numX((m) => {
        setup(m)
        return g(m)
      })
      out.bool = v.bool
      out.ref = v.ref
    }
    return out
  }

  /** Notes the variables whose arrays and objects live on. */
  finish() {
    const { s } = this
    for (const v of this.held) {
      const { lookback, carry } = s.slots[v.slot]
      if (v.ref.arr) {
        if (lookback !== 0) s.arrHistSlots.push(v.slot)
        if (carry) s.arrSlots.push(v.slot)
      } else if (v.ref.obj === 'chart.point' || this.types.has(v.ref.obj)) {
        if (lookback !== 0 && (!carry || lookback !== 1)) s.objHistSlots.push(v.slot)
        else if (carry) s.objSlots.push(v.slot)
      }
    }
    s.cost = 1 + Math.trunc(this.work.n / 2)
  }
}

export const argv = (v: Cx): Argv => ({ v, name: '', t: null })

/** v, an error in it noted to be at the place at. */
function placed(v: Cx, at: number): Cx {
  if (at < 0) return v
  const out = clone(v)
  const { f, s, tu } = v
  const wrap =
    <T>(g: (m: Machine) => T) =>
    (m: Machine): T => {
      try {
        return g(m)
      } catch (e) {
        throw located(e, at)
      }
    }
  if (f as NumFn | undefined) out.f = wrap(f)
  if (s as StrFn | undefined) out.s = wrap(s)
  if (tu as TupleFn | undefined) out.tu = wrap(tu)
  return out
}

/** Where the expression x begins. */
function leftmost(x: Expr): number {
  let at = x.t.start
  for (;;) {
    let next: Expr | null = null
    if (x.k === 'binary') next = x.l
    else if (x.k === 'index' || x.k === 'field') next = x.x
    else if (x.k === 'ternary') next = x.c
    else if (x.k === 'call') next = x.recv
    if (next === null) return at
    x = next
    at = Math.min(at, x.t.start)
  }
}

/** Gives a function's parameters their values, and runs its body. */
function binder(nums: { f: NumFn; slot: number }[], strs: { s: StrFn; slot: number }[], b: Block): Act {
  const body: Act = b.fs.length === 0 ? () => {} : (m) => runBlock(m, b)
  if (strs.length === 0) {
    if (nums.length === 0) return body
    if (nums.length === 1) {
      const { f, slot } = nums[0]
      return (m) => {
        m.regs[slot] = f(m)
        body(m)
      }
    }
    if (nums.length === 2) {
      const [a, c] = nums
      return (m) => {
        m.regs[a.slot] = a.f(m)
        m.regs[c.slot] = c.f(m)
        body(m)
      }
    }
  }
  return (m) => {
    for (let i = 0; i < nums.length; i++) m.regs[nums[i].slot] = nums[i].f(m)
    for (let i = 0; i < strs.length; i++) m.str[strs[i].slot] = strs[i].s(m)
    body(m)
  }
}

/** Makes a and b the same kind, na taking the other's. */
export function unify(a: Cx, b: Cx, t: Span): [Cx, Cx] {
  if (a.k !== b.k) {
    if (a.k === kStr && isNaX(b)) b = strX('')
    else if (b.k === kStr && isNaX(a)) a = strX('')
    else bad(t, 'The two sides are of different kinds: one is text, the other a number')
  }
  if (a.k !== kFloat && a.k !== kStr) bad(t, 'Only a number or text can be here')
  return [a, b]
}

/** What l op r works out, for numbers. */
function numeric(op: string, l: Cx, r: Cx, lazy: boolean): NumFn | null {
  const a = l.f
  const b = r.f
  const k = r.konst ? r.kv : nan
  const fixed = k === k
  switch (op) {
    case '+':
      return fixed ? (m) => a(m) + k : (m) => a(m) + b(m)
    case '-':
      return fixed ? (m) => a(m) - k : (m) => a(m) - b(m)
    case '*':
      return fixed ? (m) => a(m) * k : (m) => a(m) * b(m)
    case '/':
      if (fixed && k !== 0) return (m) => a(m) / k
      return (m) => {
        const x = a(m)
        const y = b(m)
        return y === 0 ? nan : x / y
      }
    case '%':
      return (m) => {
        const x = a(m)
        const y = b(m)
        return y === 0 ? nan : x % y
      }
    case '<':
      return fixed ? (m) => (a(m) < k ? 1 : 0) : (m) => (a(m) < b(m) ? 1 : 0)
    case '>':
      return fixed ? (m) => (a(m) > k ? 1 : 0) : (m) => (a(m) > b(m) ? 1 : 0)
    case '<=':
      return fixed ? (m) => (a(m) <= k ? 1 : 0) : (m) => (a(m) <= b(m) ? 1 : 0)
    case '>=':
      return fixed ? (m) => (a(m) >= k ? 1 : 0) : (m) => (a(m) >= b(m) ? 1 : 0)
    case '==':
      if (fixed) return (m) => (a(m) === k ? 1 : 0)
      return (m) => {
        const x = a(m)
        const y = b(m)
        return x === y || (x !== x && y !== y) ? 1 : 0
      }
    case '!=':
      if (fixed) return (m) => (a(m) !== k ? 1 : 0)
      return (m) => {
        const x = a(m)
        const y = b(m)
        return x === y || (x !== x && y !== y) ? 0 : 1
      }
    case 'and':
      if (lazy) return (m) => (truth(a(m)) && truth(b(m)) ? 1 : 0)
      return (m) => {
        const x = truth(a(m))
        const y = truth(b(m))
        return x && y ? 1 : 0
      }
    case 'or':
      if (lazy) return (m) => (truth(a(m)) || truth(b(m)) ? 1 : 0)
      return (m) => {
        const x = truth(a(m))
        const y = truth(b(m))
        return x || y ? 1 : 0
      }
  }
  return null
}

const boolOps = new Set(['==', '!=', '<', '>', '<=', '>=', 'and', 'or'])

/** Built-ins that are true or false. */
const boolNames =
  /^(na|bool|ta\.(cross|crossover|crossunder|rising|falling)|cross|crossover|crossunder|rising|falling|str\.(contains|startswith|endswith)|input\.bool|barstate\..*|timeframe\.(is.*|change)|session\..*)$/

/** Those that give back what they are given. */
const sameKind = new Set(['nz', 'fixnan', 'ta.valuewhen', 'valuewhen'])

/** What a container's method name gives, marked when that is true or false. */
const asked = (name: string, v: Cx) => (name === 'includes' || name === 'contains' ? boolX(v) : v)

/** Whether what is a or b is true or false; na goes with either. */
function bothBool(a: Cx, b: Cx): boolean {
  return (a.bool && (b.bool || isNaX(b))) || (b.bool && isNaX(a))
}

/** The value of the block that pick chooses, the last one being else's; test is
 *  the condition of an if with one alone. */
function branches(t: Span, pick: (m: Machine) => number, blocks: Block[], vals: Cx[], test: NumFn | null = null): Cx {
  let k = vals[vals.length - 1].k
  for (const v of vals.slice(0, -1)) if (v.k === kStr || v.k === kTuple) k = v.k
  const all = vals.map((v) => {
    if (v.k === k) return v
    if (isNaX(v)) return k === kStr ? strX('') : v
    if (v.k === kVoid || v.k === kPlot || v.k === kHline) return k === kStr ? strX('') : naRef
    return bad(t, 'The branches give values of different kinds')
  })
  // Blocks that hold nothing to run are not entered.
  const run = blocks.map((b) => (b.fs.length > 0 ? b : null))
  if (k === kStr) {
    const fs = all.map((v) => v.s)
    return textX((m) => {
      const i = pick(m)
      const b = run[i]
      if (b !== null) runBlock(m, b)
      return fs[i](m)
    })
  }
  if (k === kTuple) {
    const n = all.find((v) => v.k === kTuple)!.n
    const refs: Ref[] = new Array<Ref>(n).fill(noRef)
    for (const v of all) {
      if (v.k !== kTuple) continue
      if (v.n !== n) bad(t, 'The branches give different numbers of values')
      v.refs.forEach((r, j) => (refs[j] = orRef(refs[j], r)))
    }
    const none = new Array<number>(n).fill(nan)
    const fs = all.map((v) => (v.k === kTuple ? v.tu : () => none))
    const out = tupleX(n, (m) => {
      const i = pick(m)
      const b = run[i]
      if (b !== null) runBlock(m, b)
      return fs[i](m)
    })
    out.refs = refs
    const tuples = all.filter((v) => v.k === kTuple)
    out.bools = refs.map((_, j) => tuples.every((v) => v.bools[j] === true))
    return out
  }
  const fs = all.map((v) => v.f)
  let out: Cx
  if (test !== null) {
    const [yes, no] = run
    const [f, g] = all.map((v) => (isNaX(v) ? null : v.f))
    out = numX((m) => {
      const c = test(m)
      const on = c !== 0 && c === c
      const b = on ? yes : no
      if (b !== null) {
        runBlock(m, b)
        if (m.jump !== 0) return nan
      }
      const v = on ? f : g
      return v === null ? nan : v(m)
    })
  } else {
    out = numX((m) => {
      const i = pick(m)
      const b = run[i]
      if (b !== null) {
        runBlock(m, b)
        if (m.jump !== 0) return nan
      }
      return fs[i](m)
    })
  }
  for (const v of all) out.ref = orRef(out.ref, v.ref)
  out.bool = all.reduce((a, b) => (bothBool(a, b) ? (isNaX(a) ? b : a) : naRef)).bool
  return out
}

/** The history of a buffer. */
export function bufHist(buf: number): HistFn {
  return (m, k) => (k > m.i ? nan : k === 0 ? m.regs[buf] : m.buf[buf][(m.i - k) & m.masks[buf]])
}

/** Whether ns.name(…), ns a variable of the script's named as a kind of
 *  drawing (for line in line.all), is that kind's function: one that is no
 *  method, as line.new, or given more arguments than its method takes, as
 *  line.delete(line). */
function shadowedCall(ns: string, name: string, x: CallX): boolean {
  const meth = objMethods[ns]?.[name]
  return meth !== undefined && (meth.params[0] !== 'id' || x.args.length > meth.params.length - 1)
}

/** Reads a script; throws a CompileError. */
export function compileSource(src: string): Program {
  try {
    return compile1(src)
  } catch (e) {
    if (e instanceof RangeError) throw new CompileError({ start: 0, end: 1 }, 'The script nests too deeply')
    throw e
  }
}

function compile1(src: string): Program {
  const body = parse(src)
  const s = new Program(src)
  const v = /\/\/\s*@version\s*=\s*(\d+)/.exec(src)
  if (v) s.version = Math.min(Number(v[1]), 1e6)
  const c = new Compiler(s)
  for (const [name, f] of preludeFuncs()) {
    c.funcs.set(name, f)
    c.prelude.add(f)
  }
  for (const st of body) {
    // functions and types can be used before they are defined
    if (st.k === 'func') {
      if (st.method) c.methods.set(st.name, [...(c.methods.get(st.name) ?? []), st])
      else c.funcs.set(st.name, st)
    } else if (st.k === 'type') {
      if (c.types.has(st.name) || c.enums.has(st.name)) bad(st.t, `The type ${st.name} is already defined`)
      c.types.set(st.name, { name: st.name, fields: [], nums: 0, strs: 0, defined: false })
    } else if (st.k === 'enum') {
      declareEnum(c, st)
    }
  }
  for (const st of body) if (st.k === 'type') declareType(c, st)
  const run = c.block(body, c.global)
  if (!s.declared) bad({ start: 0, end: Math.min(src.length, 1) }, 'The indicator("name") line is missing')
  c.finish()
  s.run = run
  return s
}
