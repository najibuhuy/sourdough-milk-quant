// Pine Script engine, a TypeScript port of OpenBar's work/pine.
// MIT License, Copyright (c) 2026 margbug01. See LICENSE-OpenBar.

/** Where something is in the source, in UTF-16 code units. */
export interface Span {
  start: number
  end: number
}

/** A problem with a script found while compiling it. */
export class CompileError extends Error {
  start: number
  end: number
  constructor(at: Span, msg: string) {
    super(msg)
    this.start = at.start
    this.end = at.end
  }
}

/** A problem that stops a script while it runs. */
export class RunError extends Error {
  /** source offset of the statement that failed, -1 when unknown */
  start = -1
  /** the bar it failed on, -1 when unknown */
  bar = -1
}

/** Line and column, from 1, of an offset of src. */
export function lineCol(src: string, off: number): { line: number; col: number } {
  off = Math.min(Math.max(off, 0), src.length)
  let line = 1
  let last = -1
  for (let i = src.indexOf('\n'); i >= 0 && i < off; i = src.indexOf('\n', i + 1)) {
    line++
    last = i
  }
  return { line, col: off - last }
}

/** Text as Go's %q writes it. */
export function quote(s: string): string {
  let out = '"'
  for (const ch of s) {
    const c = ch.codePointAt(0)!
    if (ch === '"' || ch === '\\') out += '\\' + ch
    else if (ch === '\n') out += '\\n'
    else if (ch === '\t') out += '\\t'
    else if (ch === '\r') out += '\\r'
    else if (c < 32 || c === 127) out += '\\x' + c.toString(16).padStart(2, '0')
    else out += ch
  }
  return out + '"'
}

/** Stops compiling, at a place in the source. */
export function bad(at: Span | null, msg: string): never {
  throw new CompileError(at ?? { start: 0, end: 1 }, msg)
}
