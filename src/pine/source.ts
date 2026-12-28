// Pine Script engine, a TypeScript port of OpenBar's work/pine.
// MIT License, Copyright (c) 2026 margbug01. See LICENSE-OpenBar.

// The bar's own values, as close and hl2, and the true range.

import { numX, Sources, type Cx, type HistFn, type Machine, type NumFn } from './core'
import { clamp, nan } from './num'

const values: Record<string, (m: Machine, i: number) => number> = {
  open: (m, i) => m.O[i],
  high: (m, i) => m.H[i],
  low: (m, i) => m.L[i],
  close: (m, i) => m.C[i],
  volume: (m, i) => m.V[i],
  hl2: (m, i) => (m.H[i] + m.L[i]) / 2,
  hlc3: (m, i) => (m.H[i] + m.L[i] + m.C[i]) / 3,
  ohlc4: (m, i) => (m.O[i] + m.H[i] + m.L[i] + m.C[i]) / 4,
  hlcc4: (m, i) => (m.H[i] + m.L[i] + 2 * m.C[i]) / 4,
}

const now: Record<string, NumFn> = {
  open: (m) => m.O[m.i],
  high: (m) => m.H[m.i],
  low: (m) => m.L[m.i],
  close: (m) => m.C[m.i],
  volume: (m) => m.V[m.i],
  hl2: (m) => (m.H[m.i] + m.L[m.i]) / 2,
  hlc3: (m) => (m.H[m.i] + m.L[m.i] + m.C[m.i]) / 3,
  ohlc4: (m) => (m.O[m.i] + m.H[m.i] + m.L[m.i] + m.C[m.i]) / 4,
  hlcc4: (m) => (m.H[m.i] + m.L[m.i] + 2 * m.C[m.i]) / 4,
}

const past: Record<string, HistFn> = {
  open: (m, k) => (k > m.i ? nan : m.O[m.i - k]),
  high: (m, k) => (k > m.i ? nan : m.H[m.i - k]),
  low: (m, k) => (k > m.i ? nan : m.L[m.i - k]),
  close: (m, k) => (k > m.i ? nan : m.C[m.i - k]),
  volume: (m, k) => (k > m.i ? nan : m.V[m.i - k]),
}

/** The value key of bar i. */
export function sourceValue(m: Machine, i: number, key: string): number {
  return values[key](m, i)
}

/** The value key k bars back. */
export function sourceHist(m: Machine, k: number, key: string): number {
  return k > m.i ? nan : values[key](m, m.i - k)
}

/** A bar's value as an expression. */
export function barX(key: string): Cx {
  const v = numX(now[key])
  v.hist = past[key] ?? ((m, k) => sourceHist(m, k, key))
  v.source = key
  return v
}

export function sourceIdx(v: number): number {
  return v === v ? clamp(Math.trunc(v), 0, Sources.length - 1) : 0
}

/** The true range; na on the first bar unless handleNa, then high - low. */
export function trueRange(m: Machine, handleNa: boolean): number {
  const { i } = m
  const h = m.H[i]
  const l = m.L[i]
  if (i === 0) return handleNa ? h - l : nan
  const pc = m.C[i - 1]
  return Math.max(h - l, Math.max(Math.abs(h - pc), Math.abs(l - pc)))
}
