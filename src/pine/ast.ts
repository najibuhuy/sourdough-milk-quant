// Pine Script engine, a TypeScript port of OpenBar's work/pine.
// MIT License, Copyright (c) 2026 margbug01. See LICENSE-OpenBar.

import type { Token } from './lex'

export type Expr =
  | { k: 'num'; t: Token }
  | { k: 'str'; t: Token }
  | { k: 'color'; t: Token }
  | { k: 'bool'; t: Token; v: boolean }
  | { k: 'na'; t: Token }
  | NameRef
  | CallX
  | IndexX
  | { k: 'unary'; t: Token; op: string; x: Expr }
  | BinaryX
  | { k: 'ternary'; t: Token; c: Expr; a: Expr; b: Expr }
  | TupleX
  | IfX
  | SwitchX
  | FieldX

/** A variable or a built-in one, as close or ta.tr. */
export interface NameRef {
  k: 'name'
  t: Token
}

export interface CallX {
  k: 'call'
  /** the function's name */
  t: Token
  fn: string
  args: ArgX[]
  /** what a method is called on, as lines.shift() in lines.shift().delete() */
  recv: Expr | null
}

export interface IndexX {
  k: 'index'
  t: Token
  x: Expr
  off: Expr
}

export interface BinaryX {
  k: 'binary'
  t: Token
  op: string
  l: Expr
  r: Expr
}

export interface TupleX {
  k: 'tuple'
  t: Token
  xs: Expr[]
}

export interface IfX {
  k: 'if'
  t: Token
  conds: Expr[]
  blocks: Stmt[][]
  /** null without else */
  els: Stmt[] | null
}

export interface SwitchX {
  k: 'switch'
  t: Token
  /** null when each case is a condition */
  subject: Expr | null
  cases: SwitchCase[]
}

export interface SwitchCase {
  /** null for the default */
  match: Expr | null
  body: Stmt[]
}

/** x.name, a field of what x gives; name runs on, as b.c, for a field's field. */
export interface FieldX {
  k: 'field'
  t: Token
  x: Expr
  name: string
}

export interface ArgX {
  name: string
  x: Expr
  t: Token
}

export type Stmt =
  | DeclS
  | TupleDeclS
  | AssignS
  | { k: 'expr'; x: Expr }
  | ForS
  | ForInS
  | { k: 'while'; t: Token; cond: Expr; body: Stmt[] }
  | { k: 'break'; t: Token }
  | { k: 'continue'; t: Token }
  | FuncS
  | TypeS
  | EnumS

export interface DeclS {
  k: 'decl'
  t: Token
  /** '', 'var' or 'varip' */
  mode: string
  typ: string
  name: string
  x: Expr
}

export interface TupleDeclS {
  k: 'tupleDecl'
  t: Token
  names: Token[]
  x: Expr
}

export interface AssignS {
  k: 'assign'
  t: Token
  name: string
  /** := += -= *= /= %= */
  op: string
  x: Expr
}

export interface ForS {
  k: 'for'
  t: Token
  v: string
  from: Expr
  to: Expr
  by: Expr | null
  body: Stmt[]
}

/** for x in a, for [i, x] in a */
export interface ForInS {
  k: 'forIn'
  t: Token
  idx: string
  v: string
  arr: Expr
  body: Stmt[]
}

export interface FuncS {
  k: 'func'
  t: Token
  name: string
  /** called on its first parameter, as x.name(…) */
  method: boolean
  params: ParamX[]
  body: Stmt[]
}

export interface ParamX {
  t: Token
  /** as written, '' when not */
  typ: string
  def: Expr | null
}

/** type name and its fields. */
export interface TypeS {
  k: 'type'
  t: Token
  name: string
  fields: TypeField[]
}

export interface TypeField {
  t: Token
  typ: string
  /** null for na */
  def: Expr | null
}

/** enum name and its fields, each perhaps = "its title". */
export interface EnumS {
  k: 'enum'
  t: Token
  name: string
  fields: Token[]
  titles: (Expr | null)[]
}
