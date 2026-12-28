// Pine Script engine, a TypeScript port of OpenBar's work/pine.
// MIT License, Copyright (c) 2026 margbug01. See LICENSE-OpenBar.

import { CompileError } from './err'

export const tkIdent = 0 // names, keywords and qualified names as ta.sma
export const tkNum = 1
export const tkStr = 2
export const tkColor = 3 // #RRGGBB or #RRGGBBAA
export const tkOp = 4

export interface Token {
  kind: number
  /** an identifier's or operator's text, a string's value */
  text: string
  num: number
  start: number
  end: number
}

/** A logical line: its indentation level and its tokens, physical lines
 *  continued onto it joined. */
export interface Line {
  level: number
  toks: Token[]
}

const ops2 = [':=', '+=', '-=', '*=', '/=', '%=', '==', '!=', '<=', '>=', '=>']
const ops1 = '+-*/%<>=?:,()[].!'

const reLetter = /^\p{L}/u
const reWordChar = /^[\p{L}\p{Nd}]/u

function identStart(s: string, i: number): boolean {
  if (i >= s.length) return false
  const c = s.charCodeAt(i)
  if (c < 128) return (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || c === 95
  return reLetter.test(String.fromCodePoint(s.codePointAt(i)!))
}

/** The length of the word character at i of s, 0 for none. */
function wordChar(s: string, i: number): number {
  const c = s.charCodeAt(i)
  if (c < 128) return (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || c === 95 || (c >= 48 && c <= 57) ? 1 : 0
  const ch = String.fromCodePoint(s.codePointAt(i)!)
  return reWordChar.test(ch) ? ch.length : 0
}

const isDigit = (c: number) => c >= 48 && c <= 57
const isHex = (c: number) => isDigit(c) || (c >= 97 && c <= 102) || (c >= 65 && c <= 70)

/** Splits src into logical lines. A physical line goes on the one before it
 *  while brackets are open, when it ends with an operator or a comma, or when
 *  it is indented by a number of spaces that is not a whole number of levels
 *  (four spaces, or a tab). */
export function lines(src: string): Line[] {
  const out: Line[] = []
  let depth = 0
  let start = 0
  while (start < src.length) {
    let nl = src.indexOf('\n', start)
    const next = nl < 0 ? src.length : nl + 1
    if (nl < 0) nl = src.length
    let end = nl
    while (end > start && src.charCodeAt(end - 1) === 13) end--
    let indent = 0
    let i = start
    for (; i < end; i++) {
      const c = src.charCodeAt(i)
      if (c === 32) indent++
      else if (c === 9) indent += 4
      else break
    }
    const toks = tokenize(src, i, end)
    start = next
    if (toks.length === 0) continue
    const n = out.length
    if (n > 0 && (depth > 0 || indent % 4 !== 0 || continues(out[n - 1].toks))) {
      const to = out[n - 1].toks
      for (const t of toks) to.push(t)
    } else {
      out.push({ level: Math.floor(indent / 4), toks })
    }
    for (const t of toks) {
      if (t.kind !== tkOp) continue
      if (t.text === '(' || t.text === '[') depth++
      else if (t.text === ')' || t.text === ']') depth = Math.max(depth - 1, 0)
    }
  }
  return out
}

const continuing = new Set([',', '+', '-', '*', '/', '%', '?', ':', '==', '!=', '<', '>', '<=', '>=', '(', '['])

/** Whether a line ending with toks goes on on the next. */
function continues(toks: Token[]): boolean {
  const t = toks[toks.length - 1]
  if (t.kind === tkIdent) return t.text === 'and' || t.text === 'or' || t.text === 'not'
  return t.kind === tkOp && continuing.has(t.text)
}

/** Splits one physical line, from i to end of s, into tokens, up to a comment. */
function tokenize(s: string, i: number, end: number): Token[] {
  const toks: Token[] = []
  while (i < end) {
    const c = s.charCodeAt(i)
    if (c === 32 || c === 9 || c === 13) {
      i++
    } else if (c === 47 && i + 1 < end && s.charCodeAt(i + 1) === 47) {
      return toks
    } else if (c === 34 || c === 39) {
      let j = i + 1
      let b = ''
      for (; j < end && s.charCodeAt(j) !== c; j++) {
        if (s.charCodeAt(j) === 92 && j + 1 < end) {
          j++
          const e = s[j]
          b += e === 'n' ? '\n' : e === 't' ? '\t' : e
          continue
        }
        b += s[j]
      }
      if (j >= end) throw new CompileError({ start: i, end }, 'The string has no closing quote')
      toks.push({ kind: tkStr, text: b, num: 0, start: i, end: j + 1 })
      i = j + 1
    } else if (c === 35) {
      let j = i + 1
      while (j < end && isHex(s.charCodeAt(j))) j++
      const n = j - i - 1
      if (n !== 6 && n !== 8) throw new CompileError({ start: i, end: j }, 'Write colors as #RRGGBB or #RRGGBBAA')
      toks.push({ kind: tkColor, text: s.slice(i, j), num: 0, start: i, end: j })
      i = j
    } else if (isDigit(c) || (c === 46 && i + 1 < end && isDigit(s.charCodeAt(i + 1)))) {
      let j = i
      while (j < end && (isDigit(s.charCodeAt(j)) || s.charCodeAt(j) === 46)) j++
      if (j < end && (s[j] === 'e' || s[j] === 'E')) {
        let k = j + 1
        if (k < end && (s[k] === '+' || s[k] === '-')) k++
        if (k < end && isDigit(s.charCodeAt(k))) {
          j = k
          while (j < end && isDigit(s.charCodeAt(j))) j++
        }
      }
      const text = s.slice(i, j)
      const v = Number(text)
      if (!Number.isFinite(v)) throw new CompileError({ start: i, end: j }, `Cannot read the number ${text}`)
      toks.push({ kind: tkNum, text, num: v, start: i, end: j })
      i = j
    } else if (identStart(s, i)) {
      let j = i
      while (j < end) {
        const n = wordChar(s, j)
        if (n > 0) {
          j += n
          continue
        }
        // A dot followed by a name goes on the name: ta.sma, color.red.
        if (s.charCodeAt(j) === 46 && j + 1 < end && identStart(s, j + 1)) {
          j++
          continue
        }
        break
      }
      toks.push({ kind: tkIdent, text: s.slice(i, j), num: 0, start: i, end: j })
      i = j
    } else {
      let op = ''
      if (s.startsWith('...', i)) op = '...'
      else {
        const two = s.slice(i, i + 2)
        if (ops2.includes(two)) op = two
        else if (ops1.includes(s[i])) op = s[i]
      }
      if (op === '') {
        const ch = String.fromCodePoint(s.codePointAt(i)!)
        throw new CompileError({ start: i, end: i + ch.length }, `Cannot read the character '${ch}'`)
      }
      toks.push({ kind: tkOp, text: op, num: 0, start: i, end: i + op.length })
      i += op.length
    }
  }
  return toks
}
