// Pine Script engine, a TypeScript port of OpenBar's work/pine.
// MIT License, Copyright (c) 2026 margbug01. See LICENSE-OpenBar.

import type { CallX } from './ast'
import type { Compiler } from './compile'
import { given, isNaX, kFloat, konstX, kStr, strX, type Cx } from './core'
import { bad } from './err'

/** A built-in function: its parameters by name, in order, and how a call of it
 *  compiles. */
export interface Bfn {
  params: string[]
  /** the same arguments give the same value: constant for constants */
  pure?: boolean
  /** only at the top level of the script */
  global?: boolean
  compile: (c: Compiler, a: Cx[], x: CallX) => Cx
}

export const builtinVars: Record<string, (c: Compiler) => Cx> = Object.create(null)
export const builtinFuncs: Record<string, Bfn> = Object.create(null)

/** Checks that the arguments named are given, and are numbers. */
export function need(x: CallX, a: Cx[], params: string[], names: string[]) {
  for (const n of names) {
    const v = a[params.indexOf(n)]
    if (v === undefined || !given(v)) bad(x.t, `${x.fn} is missing the argument ${n}`)
    if (v.k !== kFloat) bad(v.tok, `${x.fn}'s argument ${n} must be a number`)
  }
}

/** need for the arguments that are texts; na becomes the text that is na. */
export function needText(x: CallX, a: Cx[], params: string[], names: string[]) {
  for (const n of names) {
    const i = params.indexOf(n)
    if (!given(a[i])) bad(x.t, `${x.fn} is missing the argument ${n}`)
    if (isNaX(a[i])) a[i] = strX('')
    else if (a[i].k !== kStr) bad(a[i].tok, `${x.fn}'s argument ${n} must be text`)
  }
}

/** a, or def when not given. */
export function or(a: Cx, def: number): Cx {
  return given(a) ? a : konstX(def)
}

/** A function of numbers, those named to be given. */
export function fn(params: string[], names: string[], compile: (c: Compiler, a: Cx[], x: CallX) => Cx): Bfn {
  return {
    params,
    compile(c, a, x) {
      need(x, a, params, names)
      a.forEach((v, i) => {
        if (given(v) && v.k !== kFloat) bad(v.tok, `${x.fn}'s argument ${params[Math.min(i, params.length - 1)]} must be a number`)
      })
      return compile(c, a, x)
    },
  }
}
