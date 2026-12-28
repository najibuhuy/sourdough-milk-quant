// Pine Script engine, a TypeScript port of OpenBar's work/pine.
// MIT License, Copyright (c) 2026 margbug01. See LICENSE-OpenBar.

import type { ArgX, CallX, Expr, FuncS, IfX, Stmt, SwitchCase, SwitchX, TupleDeclS, TupleX, TypeS, EnumS } from './ast'
import { CompileError, quote } from './err'
import { lines, tkColor, tkIdent, tkNum, tkOp, tkStr, type Line, type Token } from './lex'

/** The words that are not names. */
const keywords = new Set(['and', 'or', 'not', 'if', 'else', 'for', 'to', 'by', 'in', 'while', 'switch', 'var', 'varip'])

/** Bounds how deep one line's expression nests: the parser and the compiler
 *  recurse into it. */
const maxLineTokens = 20_000

const unsupportedWords: Record<string, string> = {
  import: 'Importing libraries is not supported',
  export: 'export (libraries) is not supported',
}

/** The types written with the types they hold: array<float>, matrix<int>,
 *  map<string, float>. */
const containers = new Set(['array', 'matrix', 'map'])

const levels = [['or'], ['and'], ['==', '!='], ['<', '>', '<=', '>='], ['+', '-'], ['*', '/', '%']]

const reassignOps = new Set([':=', '+=', '-=', '*=', '/=', '%='])

export function parse(src: string): Stmt[] {
  const ls = lines(src)
  for (const l of ls) {
    if (l.toks.length > maxLineTokens) {
      throw new CompileError(l.toks[0], `This line is too long: ${maxLineTokens} words at most`)
    }
  }
  if (ls.length > 0 && ls[0].level !== 0) throw new CompileError(ls[0].toks[0], 'The first line cannot be indented')
  const p = new Parser(ls)
  const body = p.block(0)
  if (p.li < ls.length) throw new CompileError(ls[p.li].toks[0], 'Wrong indentation')
  return body
}

function describe(t: Token): string {
  switch (t.kind) {
    case tkStr:
      return quote(t.text)
    case tkNum:
    case tkColor:
      return t.text
  }
  return `"${t.text}"`
}

class Parser {
  li = 0
  private toks: Token[] = []
  private ti = 0
  /** the end of the line being parsed, for errors */
  private end: Token = { kind: tkOp, text: '', num: 0, start: 0, end: 1 }
  /** the line goes on, past a comma, with another statement: a = 0, b = 0 */
  private more = false

  constructor(private readonly lines: Line[]) {}

  /** The lines at level, up to one less indented. */
  block(level: number): Stmt[] {
    const out: Stmt[] = []
    while (this.more || this.li < this.lines.length) {
      if (!this.more) {
        const l = this.lines[this.li]
        if (l.level < level) break
        if (l.level > level) {
          throw new CompileError(l.toks[0], 'Wrong indentation: this line goes in further than the one above, which does not open an if, a for, a function or the like')
        }
        this.startLine()
      }
      this.more = false
      out.push(this.stmt(level))
    }
    return out
  }

  /** The block below the line just parsed, which must have one. */
  private indented(level: number, after: Token): Stmt[] {
    if (this.li >= this.lines.length || this.lines[this.li].level <= level) {
      throw new CompileError(after, 'Missing the indented block below')
    }
    return this.block(level + 1)
  }

  private startLine() {
    const l = this.lines[this.li++]
    this.toks = l.toks
    this.ti = 0
    const last = l.toks[l.toks.length - 1]
    this.end = { kind: tkOp, text: '', num: 0, start: last.end, end: last.end + 1 }
  }

  private peek(): Token {
    return this.ti < this.toks.length ? this.toks[this.ti] : this.end
  }

  private peekAt(k: number): Token {
    return this.ti + k < this.toks.length ? this.toks[this.ti + k] : this.end
  }

  private atEnd(): boolean {
    return this.ti >= this.toks.length
  }

  private next(): Token {
    const t = this.peek()
    if (this.ti < this.toks.length) this.ti++
    return t
  }

  private isOp(s: string): boolean {
    if (this.ti >= this.toks.length) return false
    const t = this.toks[this.ti]
    return t.kind === tkOp && t.text === s
  }

  private isWord(s: string): boolean {
    if (this.ti >= this.toks.length) return false
    const t = this.toks[this.ti]
    return t.kind === tkIdent && t.text === s
  }

  private opAt(k: number, s: string): boolean {
    const t = this.peekAt(k)
    return t.kind === tkOp && t.text === s
  }

  private expect(s: string): Token {
    if (!this.isOp(s)) {
      const t = this.peek()
      if (this.atEnd()) throw new CompileError(t, `Missing ${s} here`)
      throw new CompileError(t, `Expected ${s} here, not ${t.text}`)
    }
    return this.next()
  }

  private lineDone() {
    if (!this.atEnd()) {
      const t = this.peek()
      throw new CompileError(t, `This line has an extra ${describe(t)}`)
    }
  }

  /** Whether the parser is at a word of a type before a name, as series,
   *  float or a type of the script's own: a name followed by a name. */
  private isTypeWord(): boolean {
    const t = this.peek()
    const n = this.peekAt(1)
    return this.ti + 1 < this.toks.length && t.kind === tkIdent && n.kind === tkIdent && !keywords.has(t.text) && !keywords.has(n.text)
  }

  /** A statement, from the parser's place in its line. */
  private stmt(level: number): Stmt {
    const t = this.peek()
    if (t.kind === tkIdent) {
      if (Object.hasOwn(unsupportedWords, t.text)) throw new CompileError(t, unsupportedWords[t.text])
      switch (t.text) {
        case 'if':
        case 'switch':
          return { k: 'expr', x: this.blockExpr(level) }
        case 'for':
          return this.forStmt(level)
        case 'while': {
          this.next()
          const cond = this.expr()
          this.lineDone()
          return { k: 'while', t, cond, body: this.indented(level, t) }
        }
        case 'break':
        case 'continue':
          this.next()
          this.lineDone()
          return { k: t.text, t }
        case 'type':
          if (this.peekAt(1).kind === tkIdent && this.toks.length === 2) return this.typeDef(level)
          break
        case 'enum':
          if (this.peekAt(1).kind === tkIdent && this.toks.length === 2) return this.enumDef(level)
          break
        case 'method':
          if (this.peekAt(1).kind === tkIdent) {
            this.next()
            if (!this.isFuncDef()) throw new CompileError(t, 'Write a method as method name(type param, …) =>')
            return this.funcDef(level, true)
          }
      }
      if (this.opAt(1, '(') && this.isFuncDef()) return this.funcDef(level, false)
    }
    if (this.isOp('[') && this.isTupleDecl()) return this.tupleDecl(level)
    // A declaration: [var|varip] [type words] name = …
    const save = this.ti
    let mode = ''
    let typ = ''
    if (this.isWord('var') || this.isWord('varip')) mode = this.next().text
    while (this.isTypeWord()) typ = this.next().text
    const ct = this.containerType()
    if (ct !== '') typ = ct
    if (this.peek().kind === tkIdent && this.opAt(1, '=')) {
      const name = this.next()
      this.next()
      const x = this.stmtValue(level)
      return { k: 'decl', t: name, mode, typ, name: name.text, x }
    }
    if (mode !== '' || typ !== '') throw new CompileError(this.peek(), 'Declare a variable as name = value')
    this.ti = save
    if (this.atReassign()) {
      const name = this.next()
      const op = this.next()
      const x = this.stmtValue(level)
      return { k: 'assign', t: name, name: name.text, op: op.text, x }
    }
    const x = this.expr()
    if (this.isOp('=')) throw new CompileError(this.peek(), "Only a variable's name goes left of =")
    this.stmtDone()
    return { k: 'expr', x }
  }

  /** What follows a declaration's = or an assignment's :=, as valueExpr's,
   *  but a comma may end it, another statement following. */
  private stmtValue(level: number): Expr {
    if (this.isWord('if') || this.isWord('switch')) return this.blockExpr(level)
    const x = this.expr()
    this.stmtDone()
    return x
  }

  /** Ends a statement: at the end of its line, or at a comma that another
   *  statement follows. */
  private stmtDone() {
    if (this.isOp(',') && this.ti + 1 < this.toks.length) {
      this.next()
      this.more = true
      return
    }
    this.lineDone()
  }

  /** Whether the parser is at a name and := or one of += -= *= /= %=. */
  private atReassign(): boolean {
    const op = this.peekAt(1)
    return this.peek().kind === tkIdent && op.kind === tkOp && reassignOps.has(op.text)
  }

  /** What follows = or :=: an expression, or an if or a switch whose blocks
   *  follow. */
  private valueExpr(level: number): Expr {
    if (this.isWord('if') || this.isWord('switch')) return this.blockExpr(level)
    const x = this.expr()
    this.lineDone()
    return x
  }

  /** An if or a switch at the parser's place in its line, which it must end,
   *  and the blocks below it. */
  private blockExpr(level: number): IfX | SwitchX {
    let t = this.next()
    if (t.text === 'switch') {
      const sw: SwitchX = { k: 'switch', t, subject: null, cases: [] }
      if (!this.atEnd()) sw.subject = this.expr()
      this.lineDone()
      if (this.li >= this.lines.length || this.lines[this.li].level <= level) {
        throw new CompileError(t, 'The switch has no branches below it')
      }
      while (this.li < this.lines.length && this.lines[this.li].level === level + 1) {
        this.startLine()
        const c: SwitchCase = { match: null, body: [] }
        if (!this.isOp('=>')) c.match = this.expr()
        const arrow = this.expect('=>')
        if (this.atEnd()) {
          c.body = this.indented(level + 1, arrow)
        } else if (this.atReassign()) {
          // "a" => x := 1, as TradingView takes it: the arm's one line a
          // reassignment.
          const name = this.next()
          const op = this.next()
          c.body = [{ k: 'assign', t: name, name: name.text, op: op.text, x: this.valueExpr(level + 1) }]
        } else {
          c.body = [{ k: 'expr', x: this.valueExpr(level + 1) }]
        }
        sw.cases.push(c)
      }
      return sw
    }
    const ix: IfX = { k: 'if', t, conds: [], blocks: [], els: null }
    for (;;) {
      const cond = this.expr()
      this.lineDone()
      const body = this.indented(level, t)
      ix.conds.push(cond)
      ix.blocks.push(body)
      if (this.li >= this.lines.length) return ix
      const l = this.lines[this.li]
      if (l.level !== level || l.toks[0].text !== 'else' || l.toks[0].kind !== tkIdent) return ix
      this.startLine()
      const et = this.next()
      if (this.isWord('if')) {
        t = this.next()
        continue
      }
      this.lineDone()
      ix.els = this.indented(level, et)
      return ix
    }
  }

  private forStmt(level: number): Stmt {
    const t = this.next()
    let idx = ''
    if (this.isOp('[')) {
      // for [i, x] in a
      this.next()
      const it = this.next()
      if (it.kind !== tkIdent) throw new CompileError(it, "for must be followed by the loop variable's name")
      idx = it.text
      this.expect(',')
    }
    const v = this.next()
    if (v.kind !== tkIdent) throw new CompileError(v, "for must be followed by the loop variable's name")
    if (idx !== '') this.expect(']')
    if (idx !== '' || this.isWord('in')) {
      if (!this.isWord('in')) throw new CompileError(this.peek(), 'Missing in here')
      this.next()
      const arr = this.expr()
      this.lineDone()
      return { k: 'forIn', t, idx, v: v.text, arr, body: this.indented(level, t) }
    }
    this.expect('=')
    const from = this.expr()
    if (!this.isWord('to')) throw new CompileError(this.peek(), 'Write a for loop as for i = 0 to 10')
    this.next()
    const to = this.expr()
    let by: Expr | null = null
    if (this.isWord('by')) {
      this.next()
      by = this.expr()
    }
    this.lineDone()
    return { k: 'for', t, v: v.text, from, to, by, body: this.indented(level, t) }
  }

  /** type name and the fields below it, one a line: a type, a name, and = its
   *  default. */
  private typeDef(level: number): Stmt {
    this.next()
    const name = this.next()
    const ts: TypeS = { k: 'type', t: name, name: name.text, fields: [] }
    if (this.li >= this.lines.length || this.lines[this.li].level <= level) {
      throw new CompileError(name, "List the type's fields below it")
    }
    while (this.li < this.lines.length && this.lines[this.li].level > level) {
      const l = this.lines[this.li]
      if (l.level !== level + 1) throw new CompileError(l.toks[0], 'Wrong indentation')
      this.startLine()
      if (this.isWord('varip')) this.next()
      let typ = this.containerType()
      if (typ === '') {
        const t = this.next()
        typ = t.text
        if (t.kind !== tkIdent) throw new CompileError(t, 'Write a field as type name, as float price')
      }
      const ft = this.next()
      if (ft.kind !== tkIdent) throw new CompileError(ft, 'Write a field as type name, as float price')
      let def: Expr | null = null
      if (this.isOp('=')) {
        this.next()
        def = this.expr()
      }
      this.lineDone()
      ts.fields.push({ t: ft, typ, def })
    }
    return ts
  }

  /** enum name and the fields below it, one a line: a name, and = its title. */
  private enumDef(level: number): Stmt {
    this.next()
    const name = this.next()
    const es: EnumS = { k: 'enum', t: name, name: name.text, fields: [], titles: [] }
    if (this.li >= this.lines.length || this.lines[this.li].level <= level) {
      throw new CompileError(name, "List the enum's fields below it")
    }
    while (this.li < this.lines.length && this.lines[this.li].level > level) {
      const l = this.lines[this.li]
      if (l.level !== level + 1) throw new CompileError(l.toks[0], 'Wrong indentation')
      this.startLine()
      const f = this.next()
      if (f.kind !== tkIdent) throw new CompileError(f, 'Write an enum field as name or name = "title"')
      let title: Expr | null = null
      if (this.isOp('=')) {
        this.next()
        title = this.expr()
      }
      this.lineDone()
      es.fields.push(f)
      es.titles.push(title)
    }
    return es
  }

  /** Whether the line, at a name and (, defines a function: the brackets close
   *  and => follows. */
  private isFuncDef(): boolean {
    let depth = 0
    for (let k = this.ti + 1; k < this.toks.length; k++) {
      const t = this.toks[k]
      if (t.kind !== tkOp) continue
      if (t.text === '(' || t.text === '[') depth++
      else if (t.text === ')' || t.text === ']') {
        depth--
        if (depth === 0) {
          const n = this.toks[k + 1]
          return n !== undefined && n.kind === tkOp && n.text === '=>'
        }
      }
    }
    return false
  }

  private funcDef(level: number, method: boolean): Stmt {
    const name = this.next()
    this.next() // (
    const f: FuncS = { k: 'func', t: name, name: name.text, method, params: [], body: [] }
    while (!this.isOp(')')) {
      let typ = ''
      while (this.isTypeWord()) typ = this.next().text
      const ct = this.containerType()
      if (ct !== '') typ = ct
      const pt = this.next()
      if (pt.kind !== tkIdent) throw new CompileError(pt, "A function's parameters must be names")
      let def: Expr | null = null
      if (this.isOp('=')) {
        this.next()
        def = this.expr()
      }
      f.params.push({ t: pt, typ, def })
      if (this.isOp(',')) this.next()
      else if (!this.isOp(')')) throw new CompileError(this.peek(), 'Separate arguments with commas')
    }
    this.next() // )
    if (method && (f.params.length === 0 || f.params[0].typ === '')) {
      throw new CompileError(name, `A method's first parameter needs its type, as method ${name.text}(pivot this)`)
    }
    const arrow = this.next()
    if (this.atEnd()) f.body = this.indented(level, arrow)
    else f.body = [{ k: 'expr', x: this.valueExpr(level) }]
    return f
  }

  /** A container's type before a name, array<int>, int[], matrix<float> or
   *  map<string, float>, as array<int>; '' for none. */
  private containerType(): string {
    const t = this.peek()
    if (t.kind !== tkIdent) return ''
    if (containers.has(t.text) && this.opAt(1, '<')) {
      this.next()
      return t.text + this.typeArgs()
    }
    if (this.opAt(1, '[') && this.opAt(2, ']') && this.peekAt(3).kind === tkIdent) {
      this.ti += 3
      return `array<${t.text}>`
    }
    return ''
  }

  /** <float> or <string, float>, as written without spaces. */
  private typeArgs(): string {
    this.next() // <
    const args: string[] = []
    for (;;) {
      const t = this.next()
      if (t.kind !== tkIdent) throw new CompileError(t, 'Types go in < >')
      args.push(t.text)
      if (!this.isOp(',')) break
      this.next()
    }
    this.expect('>')
    return `<${args.join(',')}>`
  }

  /** Whether the line is [a, b] = … */
  private isTupleDecl(): boolean {
    for (let k = this.ti; k < this.toks.length; k++) {
      const t = this.toks[k]
      if (t.kind === tkOp && t.text === ']') {
        const n = this.toks[k + 1]
        return n !== undefined && n.kind === tkOp && (n.text === '=' || n.text === ':=')
      }
    }
    return false
  }

  private tupleDecl(level: number): Stmt {
    const t = this.next()
    const names: Token[] = []
    while (!this.isOp(']')) {
      const n = this.next()
      if (n.kind !== tkIdent) throw new CompileError(n, 'Variable names go in [ ]')
      names.push(n)
      if (this.isOp(',')) this.next()
    }
    this.next()
    if (this.isOp(':=')) throw new CompileError(this.peek(), 'Assigning [a, b] with := is not supported: use =')
    this.next()
    const d: TupleDeclS = { k: 'tupleDecl', t, names, x: this.valueExpr(level) }
    return d
  }

  // The expressions, by Pine's precedence: ?: below or, and, == !=, < > <= >=,
  // + -, * / %, then the unary operators and not, then [] and calls.

  private expr(): Expr {
    if (this.isWord('if') || this.isWord('switch')) {
      throw new CompileError(this.peek(), 'An if or a switch used as a value goes after =, on a line of its own')
    }
    const c = this.binary(0)
    if (!this.isOp('?')) return c
    const t = this.next()
    const a = this.expr()
    this.expect(':')
    const b = this.expr()
    return { k: 'ternary', t, c, a, b }
  }

  private binary(lv: number): Expr {
    if (lv === levels.length) return this.unary()
    let l = this.binary(lv + 1)
    for (;;) {
      if (this.atEnd()) return l
      const t = this.peek()
      if ((t.kind !== tkOp && t.kind !== tkIdent) || !levels[lv].includes(t.text)) return l
      this.next()
      const r = this.binary(lv + 1)
      l = { k: 'binary', t, op: t.text, l, r }
    }
  }

  private unary(): Expr {
    if (this.isOp('-') || this.isOp('+') || this.isWord('not') || this.isOp('!')) {
      const t = this.next()
      const x = this.unary()
      return { k: 'unary', t, op: t.text === '!' ? 'not' : t.text, x }
    }
    let x = this.primary()
    for (;;) {
      if (this.isOp('[')) {
        const t = this.next()
        const off = this.expr()
        this.expect(']')
        x = { k: 'index', t, x, off }
      } else if (this.isOp('.') && this.peekAt(1).kind === tkIdent) {
        this.next()
        const t = this.next()
        if (this.isOp('(')) {
          this.next()
          const c: CallX = { k: 'call', t, fn: t.text, args: [], recv: x }
          this.callArgs(c)
          x = c
        } else {
          x = { k: 'field', t, x, name: t.text } // pivots.get(0).price
        }
      } else {
        return x
      }
    }
  }

  /** A call's arguments, after its (, and its ). */
  private callArgs(c: CallX) {
    while (!this.isOp(')')) {
      if (this.atEnd()) throw new CompileError(this.peek(), 'Missing )')
      let name = ''
      let nt: Token | null = null
      if (this.peek().kind === tkIdent && this.opAt(1, '=')) {
        nt = this.next()
        name = nt.text
        this.next()
      }
      const x = this.expr()
      const a: ArgX = { name, x, t: nt ?? x.t }
      c.args.push(a)
      if (this.isOp(',')) this.next()
      else if (this.atEnd()) throw new CompileError(this.peek(), 'Missing )')
      else if (!this.isOp(')')) throw new CompileError(this.peek(), 'Separate arguments with commas')
    }
    this.next()
  }

  private primary(): Expr {
    let t = this.next()
    switch (t.kind) {
      case tkNum:
        return { k: 'num', t }
      case tkStr:
        return { k: 'str', t }
      case tkColor:
        return { k: 'color', t }
      case tkIdent: {
        if (t.text === 'true' || t.text === 'false') return { k: 'bool', t, v: t.text === 'true' }
        if (t.text === 'na' && !this.isOp('(')) return { k: 'na', t }
        if (keywords.has(t.text)) throw new CompileError(t, `${t.text} does not belong here`)
        if ((t.text === 'matrix.new' || t.text === 'map.new') && this.isOp('<')) {
          t = { ...t, text: t.text + this.typeArgs() } // map.new<string,float>(…)
        }
        if (t.text === 'array.new' && this.isOp('<')) {
          this.next() // array.new<int>(…) is array.new_int(…)
          t = { ...t, text: 'array.new_' + this.next().text }
          this.expect('>')
        }
        if (!this.isOp('(')) return { k: 'name', t }
        this.next()
        const c: CallX = { k: 'call', t, fn: t.text, args: [], recv: null }
        this.callArgs(c)
        return c
      }
      case tkOp:
        if (t.text === '(') {
          const x = this.expr()
          this.expect(')')
          return x
        }
        if (t.text === '[') {
          const tu: TupleX = { k: 'tuple', t, xs: [] }
          while (!this.isOp(']')) {
            if (this.atEnd()) throw new CompileError(this.peek(), 'Missing ]')
            tu.xs.push(this.expr())
            if (this.isOp(',')) this.next()
          }
          this.next()
          return tu
        }
    }
    if (t.text === '') throw new CompileError(t, 'This line is not finished')
    throw new CompileError(t, `${describe(t)} does not belong here`)
  }
}
