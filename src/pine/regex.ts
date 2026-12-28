// Pine Script engine, a TypeScript port of OpenBar's work/pine.
// MIT License, Copyright (c) 2026 margbug01. See LICENSE-OpenBar.

// Regular expressions for str.match, with RE2's syntax: they take time in step
// with the text's length whatever the expression, where the browser's own may
// hang the page. Of the ways to match from the leftmost place on, the first
// one written counts, as with Perl's.

type Pred = (c: number) => boolean

type Node =
  | { k: 'char'; test: Pred }
  | { k: 'cat' | 'alt'; xs: Node[] }
  | { k: 'rep'; x: Node; min: number; max: number; lazy: boolean }
  | { k: 'at'; test: At }

/** Whether a place in a text, before unit i of cs, is one of a kind. */
type At = (cs: number[], i: number) => boolean

type Inst =
  | { op: 'char'; test: Pred }
  | { op: 'at'; test: At }
  /** both ways, a first; -1 for the one that follows */
  | { op: 'split'; a: number; b: number }
  | { op: 'jump'; a: number }
  | { op: 'match' }

/** Finds the first part of a text that matches; spend is told of the work. */
export type Matcher = (s: string, spend: (n: number) => void) => string

const maxRepeat = 1000
const maxProgram = 20_000

class Invalid extends Error {}

const newline = 10
const between = (lo: number, hi: number): Pred => (c) => c >= lo && c <= hi
const any = (...ps: Pred[]): Pred => (c) => ps.some((p) => p(c))
const not = (p: Pred): Pred => (c) => !p(c)

const digit = between(48, 57)
const word = any(digit, between(65, 90), between(97, 122), (c) => c === 95)
const space: Pred = (c) => c === 32 || c === 9 || c === 10 || c === 12 || c === 13
const perl: Record<string, Pred | undefined> = { d: digit, w: word, s: space, D: not(digit), W: not(word), S: not(space) }

const posix: Record<string, Pred | undefined> = {
  alnum: any(digit, between(65, 90), between(97, 122)),
  alpha: any(between(65, 90), between(97, 122)),
  ascii: between(0, 127),
  blank: (c) => c === 32 || c === 9,
  cntrl: any(between(0, 31), (c) => c === 127),
  digit,
  graph: between(33, 126),
  lower: between(97, 122),
  print: between(32, 126),
  punct: any(between(33, 47), between(58, 64), between(91, 96), between(123, 126)),
  space: any(space, (c) => c === 11),
  upper: between(65, 90),
  word,
  xdigit: any(digit, between(65, 70), between(97, 102)),
}

const isWord = (cs: number[], i: number) => i >= 0 && i < cs.length && word(cs[i])
const atBoundary: At = (cs, i) => isWord(cs, i - 1) !== isWord(cs, i)

interface Flags {
  /** either case */
  i: boolean
  /** ^ and $ at each line's ends */
  m: boolean
  /** . takes newlines */
  s: boolean
  /** x* takes as little as it can, x*? as much */
  U: boolean
}

/** The other cases of a character. */
function folded(c: number, p: Pred): boolean {
  if (p(c)) return true
  const ch = String.fromCodePoint(c)
  const lo = ch.toLowerCase()
  const up = ch.toUpperCase()
  return (lo !== ch && p(lo.codePointAt(0)!)) || (up !== ch && p(up.codePointAt(0)!))
}

class Parser {
  private i = 0
  private readonly cs: string[]
  private depth = 0
  private flags: Flags = { i: false, m: false, s: false, U: false }

  constructor(src: string) {
    this.cs = [...src]
  }

  parse(): Node {
    const x = this.alt()
    if (this.i < this.cs.length) throw new Invalid('unexpected )')
    return x
  }

  private peek(s: string): boolean {
    for (let k = 0; k < s.length; k++) if (this.cs[this.i + k] !== s[k]) return false
    return true
  }

  private take(s: string): boolean {
    if (!this.peek(s)) return false
    this.i += s.length
    return true
  }

  private alt(): Node {
    if (++this.depth > 200) throw new Invalid('nested too deeply')
    const xs = [this.cat()]
    while (this.take('|')) xs.push(this.cat())
    this.depth--
    return xs.length === 1 ? xs[0] : { k: 'alt', xs }
  }

  private cat(): Node {
    const xs: Node[] = []
    while (this.i < this.cs.length && !this.peek('|') && !this.peek(')')) {
      let x = this.atom(xs)
      if (x === null) continue
      const r = this.repeat()
      if (r !== null) {
        x = { k: 'rep', x, ...r }
        if (this.repeat() !== null) throw new Invalid('nested repetition') // a** and a*+
      }
      xs.push(x)
    }
    return xs.length === 1 ? xs[0] : { k: 'cat', xs }
  }

  private repeat(): { min: number; max: number; lazy: boolean } | null {
    let min = 0
    let max = Infinity
    if (this.take('+')) min = 1
    else if (this.take('?')) max = 1
    else if (!this.take('*')) {
      const m = /^\{(\d+)(,(\d*))?\}/.exec(this.cs.slice(this.i, this.i + 24).join(''))
      if (!m) return null
      this.i += m[0].length
      min = Number(m[1])
      if (m[2] === undefined) max = min
      else if (m[3] !== '') max = Number(m[3])
      if (min > maxRepeat || (max !== Infinity && max > maxRepeat) || max < min) throw new Invalid('bad repetition')
    }
    const lazy = this.take('?')
    return { min, max, lazy: lazy !== this.flags.U }
  }

  private char(test: Pred): Node {
    return { k: 'char', test: this.flags.i ? (c) => folded(c, test) : test }
  }

  private literal(c: number): Node {
    return this.char((v) => v === c)
  }

  /** One thing to match; null for flags, which are none. Quoted text goes to
   *  xs but for its last character. */
  private atom(xs: Node[]): Node | null {
    const ch = this.cs[this.i++]
    switch (ch) {
      case '*':
      case '+':
      case '?':
        throw new Invalid('nothing to repeat')
      case '.': {
        const all = this.flags.s
        return { k: 'char', test: (c) => all || c !== newline }
      }
      case '^': {
        const lines = this.flags.m
        return { k: 'at', test: (cs, i) => i === 0 || (lines && cs[i - 1] === newline) }
      }
      case '$': {
        const lines = this.flags.m
        return { k: 'at', test: (cs, i) => i === cs.length || (lines && cs[i] === newline) }
      }
      case '[':
        return this.char(this.set())
      case '(':
        return this.group()
      case '\\':
        break
      default:
        return this.literal(ch.codePointAt(0)!)
    }
    if (this.i >= this.cs.length) throw new Invalid('trailing \\')
    if (this.take('A')) return { k: 'at', test: (_, i) => i === 0 }
    if (this.take('z')) return { k: 'at', test: (cs, i) => i === cs.length }
    if (this.take('b')) return { k: 'at', test: atBoundary }
    if (this.take('B')) return { k: 'at', test: (cs, i) => !atBoundary(cs, i) }
    if (this.take('Q')) {
      const from = this.i
      while (this.i < this.cs.length && !this.peek('\\E')) this.i++
      const text = this.cs.slice(from, this.i).map((c) => this.literal(c.codePointAt(0)!))
      this.take('\\E')
      const last = text.pop()
      xs.push(...text)
      return last ?? null
    }
    const cls = this.escapedClass()
    return cls !== null ? this.char(cls) : this.literal(this.escape())
  }

  private group(): Node | null {
    const outer = this.flags
    if (this.take('?')) {
      const rest = this.cs.slice(this.i).join('')
      const name = /^P?<([A-Za-z0-9_]+)>/.exec(rest)
      if (name) {
        this.i += name[0].length
      } else {
        const m = /^([imsU]*)(?:-([imsU]+))?([:)])/.exec(rest)
        if (!m || (m[0] === ')')) throw new Invalid('unknown group')
        this.i += m[0].length
        const now = { ...outer }
        for (const f of m[1]) now[f as keyof Flags] = true
        for (const f of m[2] ?? '') now[f as keyof Flags] = false
        this.flags = now
        if (m[3] === ')') return null // for the rest of the group it is in
      }
    }
    const x = this.alt()
    if (!this.take(')')) throw new Invalid('missing )')
    this.flags = outer
    return x
  }

  /** What follows a \ when it is a class, as \d and \pL, null when it is not. */
  private escapedClass(): Pred | null {
    const ch = this.cs[this.i]
    const p = perl[ch]
    if (p) {
      this.i++
      return p
    }
    if (ch !== 'p' && ch !== 'P') return null
    this.i++
    let name = this.cs[this.i++] ?? ''
    if (name === '{') {
      const end = this.cs.indexOf('}', this.i)
      if (end < 0) throw new Invalid('missing }')
      name = this.cs.slice(this.i, end).join('')
      this.i = end + 1
    }
    let negated = ch === 'P'
    if (name.startsWith('^')) {
      negated = !negated
      name = name.slice(1)
    }
    if (name === 'Any') return () => !negated
    if (!/^[A-Za-z_]+$/.test(name)) throw new Invalid('unknown class')
    let re: RegExp
    try {
      re = new RegExp(name.length <= 2 ? `^\\p{${name}}$` : `^\\p{Script=${name}}$`, 'u')
    } catch {
      throw new Invalid('unknown class')
    }
    return (c) => re.test(String.fromCodePoint(c)) !== negated
  }

  /** The character what follows a \ stands for. */
  private escape(): number {
    const ch = this.cs[this.i++]
    if (ch === undefined) throw new Invalid('trailing \\')
    const at = 'afnrtv'.indexOf(ch)
    if (at >= 0) return [7, 12, 10, 13, 9, 11][at]
    if (ch === 'x') {
      const m = /^(?:\{([0-9A-Fa-f]{1,6})\}|([0-9A-Fa-f]{2}))/.exec(this.cs.slice(this.i, this.i + 8).join(''))
      const c = m ? parseInt(m[1] ?? m[2], 16) : Infinity
      if (!m || c > 0x10ffff) throw new Invalid('bad \\x')
      this.i += m[0].length
      return c
    }
    if (/[0-7]/.test(ch)) {
      const m = /^[0-7]{1,2}/.exec(this.cs.slice(this.i, this.i + 2).join(''))
      if (ch !== '0' && !m) throw new Invalid('backreference')
      this.i += m ? m[0].length : 0
      return parseInt(ch + (m ? m[0] : ''), 8)
    }
    if (/^[\0-\x7f]$/.test(ch) && !/[A-Za-z0-9]/.test(ch)) return ch.codePointAt(0)!
    throw new Invalid('unknown escape')
  }

  /** The inside of […]. */
  private set(): Pred {
    const negated = this.take('^')
    const ps: Pred[] = []
    for (let first = true; first || !this.peek(']'); first = false) {
      if (this.i >= this.cs.length) throw new Invalid('missing ]')
      if (this.peek('[:')) {
        const m = /^\[:(\^?)([a-z]+):\]/.exec(this.cs.slice(this.i, this.i + 12).join(''))
        if (m) {
          const p = posix[m[2]]
          if (!p) throw new Invalid('unknown class')
          this.i += m[0].length
          ps.push(m[1] ? not(p) : p)
          continue
        }
      }
      if (this.peek('\\')) {
        this.i++
        const cls = this.escapedClass()
        if (cls !== null) {
          ps.push(cls)
          continue
        }
        this.i--
      }
      // A - that is neither first nor last must make a range.
      if (this.peek('-') && !first && this.cs[this.i + 1] !== ']') throw new Invalid('bad range')
      const lo = this.setChar()
      let hi = lo
      if (this.peek('-') && this.i + 1 < this.cs.length && this.cs[this.i + 1] !== ']') {
        this.i++
        hi = this.setChar()
        if (hi < lo) throw new Invalid('bad range')
      }
      ps.push(between(lo, hi))
    }
    this.i++
    // In either case, a character is in a set when its other case is, and not
    // in the opposite of one then.
    let p = any(...ps)
    if (this.flags.i) {
      const plain = p
      p = (c) => folded(c, plain)
    }
    if (!negated) return p
    const whole = p
    return (c) => !whole(c)
  }

  private setChar(): number {
    if (this.take('\\')) return this.escape()
    const ch = this.cs[this.i++]
    if (ch === undefined) throw new Invalid('missing ]')
    return ch.codePointAt(0)!
  }
}

function emit(p: Inst[], x: Node) {
  if (p.length > maxProgram) throw new Invalid('too large')
  switch (x.k) {
    case 'char':
      p.push({ op: 'char', test: x.test })
      return
    case 'at':
      p.push({ op: 'at', test: x.test })
      return
    case 'cat':
      for (const y of x.xs) emit(p, y)
      return
    case 'alt': {
      const ends: { op: 'jump'; a: number }[] = []
      x.xs.forEach((y, i) => {
        if (i === x.xs.length - 1) return emit(p, y)
        const split = { op: 'split' as const, a: p.length + 1, b: 0 }
        p.push(split)
        emit(p, y)
        const end = { op: 'jump' as const, a: 0 }
        p.push(end)
        ends.push(end)
        split.b = p.length
      })
      for (const e of ends) e.a = p.length
      return
    }
  }
  const { min, max, lazy } = x
  for (let i = 0; i < min; i++) emit(p, x.x)
  const fork = (): ((end: number) => void) => {
    const split = { op: 'split' as const, a: p.length + 1, b: 0 }
    p.push(split)
    return (end) => {
      split.b = end
      if (lazy) [split.a, split.b] = [split.b, split.a]
    }
  }
  if (max === Infinity) {
    const from = p.length
    const close = fork()
    emit(p, x.x)
    p.push({ op: 'jump', a: from })
    close(p.length)
    return
  }
  const closes: ((end: number) => void)[] = []
  for (let i = min; i < max; i++) {
    closes.push(fork())
    emit(p, x.x)
  }
  for (const close of closes) close(p.length)
}

/** Makes a matcher of an expression, null for one it does not take. */
export function matcher(src: string): Matcher | null {
  const prog: Inst[] = []
  try {
    emit(prog, new Parser(src).parse())
    prog.push({ op: 'match' })
  } catch (e) {
    if (e instanceof Invalid) return null
    throw e
  }
  return (s, spend) => run(prog, s, spend)
}

/** Follows every way to match at once, in the order they count. */
function run(prog: Inst[], s: string, spend: (n: number) => void): string {
  const chars = [...s]
  const cs = chars.map((c) => c.codePointAt(0)!)
  const seen = new Int32Array(prog.length).fill(-1)
  let now: { pc: number; from: number }[] = []
  let next: typeof now = []
  let found: [number, number] | null = null

  // Adds the ways on from pc at place i.
  const add = (list: typeof now, pc: number, from: number, i: number) => {
    const todo = [pc]
    while (todo.length > 0) {
      const at = todo.pop()!
      if (seen[at] === i) continue
      seen[at] = i
      const p = prog[at]
      if (p.op === 'jump') todo.push(p.a)
      else if (p.op === 'split') todo.push(p.b, p.a)
      else if (p.op === 'at') {
        if (p.test(cs, i)) todo.push(at + 1)
      } else {
        list.push({ pc: at, from })
      }
    }
  }

  for (let i = 0; i <= cs.length; i++) {
    // now holds the ways that got here, seen marks them for i.
    if (found === null) add(now, 0, i, i)
    if (now.length === 0) {
      if (found !== null) break
      continue // it may begin further on, as \bword does
    }
    spend(1 + (now.length >> 1))
    next = []
    for (const { pc, from } of now) {
      const p = prog[pc]
      if (p.op === 'match') {
        found = [from, i]
        break // those after it count less
      }
      if (p.op === 'char' && i < cs.length && p.test(cs[i])) add(next, pc + 1, from, i + 1)
    }
    now = next
  }
  return found === null ? '' : chars.slice(found[0], found[1]).join('')
}
