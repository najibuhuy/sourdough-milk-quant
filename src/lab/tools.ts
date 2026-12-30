/** The calculators of the Quant Lab. The backend describes each one: what it
 *  asks for and what it gives back. This reads those descriptions, so that one
 *  page can draw them all. */

import { fmtDate } from '../chart/time'

export type Kind =
  | 'number' | 'integer' | 'money' | 'rate' | 'boolean' | 'text' | 'date' | 'choice' | 'numbers' | 'rates' | 'dates' | 'table'
  | 'assets' | 'bars' | 'series' | 'per_asset' | 'time' | 'row'

export interface Input {
  key: string
  label: string
  type: Kind
  default?: unknown
  about?: string
  min?: number
  max?: number
  required?: boolean
  /** it may be left empty, even with a default: what that stands for */
  empty?: string
  max_items?: number
  /** only matters while another input has one of these values */
  when?: { key: string; is: unknown[] }
  options?: { value: string | number; label: string }[]
  columns?: Input[]
  /** for per_asset: what each asset's number is */
  of?: Kind
}

export interface Output {
  key: string
  label: string
  type?: Kind
  about?: string
  show?: 'line' | 'bars' | 'table' | 'matrix' | 'note'
  x?: string
  x_type?: Kind
  first?: string
  /** what the first point of lines without x is called; 1 without */
  from?: number
  lines?: { key: string; label: string; type?: Kind }[]
  name?: string
  value?: string
  rows?: string
  cols?: string
  rows_type?: Kind
  cols_type?: Kind
  columns?: { key: string; label: string; type?: Kind }[]
}

export interface Tool {
  name: string
  group: string
  label: string
  about: string
  inputs: Input[]
  outputs: Output[]
}

export type Values = Record<string, unknown>

export const PRICES: Kind[] = ['assets', 'bars', 'series']
export const isNumber = (k?: Kind) => k === 'number' || k === 'integer' || k === 'money' || k === 'rate'

/** The value at a dotted path; the thing itself for an empty one. */
export function at(data: unknown, path: string): unknown {
  let v = data
  for (const k of path === '' ? [] : path.split('.')) {
    if (v === null || typeof v !== 'object') return undefined
    v = (v as Record<string, unknown>)[k]
  }
  return v
}

/** Whether it was emptied on purpose, and may be. */
const emptied = (i: Input, v: Values) => !!i.empty && v[i.key] === null

/** What an input holds now: what was typed, or its default. */
export const held = (i: Input, v: Values) => (emptied(i, v) ? null : (v[i.key] ?? i.default ?? null))

/** Whether an input matters, given the others. */
export function matters(i: Input, all: Input[], v: Values): boolean {
  if (!i.when) return true
  const other = all.find((o) => o.key === i.when!.key)
  return !!other && matters(other, all, v) && i.when.is.includes(held(other, v))
}

/** What is sent: only what was changed and matters; the backend fills in the
 *  rest, from the same defaults. */
export function question(t: Tool, v: Values): Values {
  return Object.fromEntries(
    t.inputs.filter((i) => !PRICES.includes(i.type) && (v[i.key] != null || emptied(i, v)) && matters(i, t.inputs, v)).map((i) => [i.key, v[i.key]]),
  )
}

/** `v` with at most `d` decimals, and at least `least`; never "-0". */
const group = (v: number, d: number, least = 0) =>
  v.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: least }).replace(/^-(0(\.0+)?)$/, '$1')
/** Five figures, so that 0.00012345 and 1,234.5 both say something. */
function figures(v: number): string {
  const a = Math.abs(v)
  if (a !== 0 && (a < 1e-4 || a >= 1e15)) return v.toExponential(2)
  return group(v, a >= 1000 ? 2 : a >= 10 ? 3 : a >= 1 ? 4 : 5)
}

export function show(v: unknown, kind?: Kind): string {
  if (v === null || v === undefined || v === '') return '—'
  if (typeof v === 'boolean') return v ? 'Yes' : 'No'
  if (Array.isArray(v)) return v.map((x) => show(x, kind)).join(', ')
  if (typeof v !== 'number') return typeof v === 'object' ? JSON.stringify(v) : String(v)
  if (!Number.isFinite(v)) return '—'
  if (kind === 'time' || kind === 'date') return fmtDate(v, 'UTC')
  if (kind === 'integer') return group(v, 0)
  if (kind === 'rate') {
    const p = v * 100
    const a = Math.abs(p)
    return `${a !== 0 && a < 0.01 ? p.toPrecision(2) : group(p, a >= 1000 ? 0 : a >= 100 ? 1 : 2)}%`
  }
  if (kind === 'money') {
    const a = Math.abs(v)
    return a !== 0 && a < 0.01 ? figures(v) : group(v, a >= 20 ? 2 : 4)
  }
  return figures(v)
}

/** Writes the numbers of one column alike, so that they line up. */
export function alike(values: unknown[], kind?: Kind): (v: unknown) => string {
  const all = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
  const by = kind === 'rate' ? 100 : 1
  const most = Math.max(0, ...all.map((v) => Math.abs(v * by)))
  const small = all.some((v) => v !== 0 && Math.abs(v * by) < 0.01)
  if ((kind !== 'rate' && kind !== 'money' && kind !== 'number' && kind !== undefined) || most >= 1e15 || small) return (v) => show(v, kind)
  const cap = kind === 'rate' ? (most >= 1000 ? 0 : 2) : most >= 20 ? 2 : 4
  let places = 0
  while (places < cap && all.some((v) => Math.abs(tidy(v * by * 10 ** places) - Math.round(tidy(v * by * 10 ** places))) > 1e-6)) places++
  return (v) => (typeof v === 'number' && Number.isFinite(v) ? `${group(v * by, places, places)}${kind === 'rate' ? '%' : ''}` : show(v, kind))
}

/** Millions and more in short, for places without room. */
export function brief(v: number, kind?: Kind): string {
  if (kind === 'rate') return show(v, kind)
  const a = Math.abs(v)
  for (const [n, s] of [[1e12, 'T'], [1e9, 'B'], [1e6, 'M']] as const) if (a >= n) return `${group(v / n, 2)}${s}`
  return show(v, kind)
}

type Num = number | null
const num = (v: unknown): Num => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/** One field of every row: of a list of objects, or of an object of lists. */
export function column(rows: unknown, key: string): unknown[] {
  if (Array.isArray(rows)) return rows.map((r) => at(r, key))
  const v = at(rows, key)
  return Array.isArray(v) ? v : []
}
export const numbers = (rows: unknown, key: string): Num[] => column(rows, key).map(num)

/** The names and values of a bar chart. */
export function named(v: unknown, o: Output): [string, Num][] {
  if (Array.isArray(v)) return v.map((r, i) => [String(at(r, o.name ?? 'name') ?? i + 1), num(o.value ? at(r, o.value) : r)])
  return v && typeof v === 'object' ? Object.entries(v).map(([k, x]) => [k, num(x)]) : []
}

/** Numbers typed as a list, with spaces, commas or lines between them. */
export function readList(text: string, kind: Kind): number[] | null {
  const parts = text.split(/[\s,;]+/).filter(Boolean)
  const all = parts.map((p) => Number(p.replace(/%$/, '')))
  if (all.some((v) => !Number.isFinite(v))) return null
  return kind === 'rates' ? all.map((v) => tidy(v / 100)) : all
}

/** Without what binary fractions leave behind: 7.000000000000001 is 7. */
export const tidy = (v: number) => Number(v.toPrecision(12))
/** A held number as it is typed, and back: rates are typed as percentages. */
export const typed = (v: unknown, kind: Kind) => (typeof v !== 'number' ? '' : String(kind === 'rate' ? tidy(v * 100) : v))
export const untyped = (s: string, kind: Kind): number | null => {
  const v = Number(s)
  return s.trim() === '' || !Number.isFinite(v) ? null : kind === 'rate' ? tidy(v / 100) : v
}
