/** The Quant Lab's questions to the backend, and what comes back. */

const API = import.meta.env.VITE_API_URL ?? ''

export async function ask<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${API}/api/quant/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const data = await res.json().catch(() => null)
  // the backend's own words, where it has any
  if (!res.ok || data === null) throw new Error(typeof data?.error === 'string' ? data.error : `the backend answered ${res.status}`)
  return data as T
}

export type Num = number | null

export interface Param {
  key: string
  label: string
  default: number
  min: number
  max: number
  step: number
}

export interface Strategy {
  id: string
  name: string
  group: string
  about: string
  params: Param[]
  ordered: [string, string] | null
  markets: number
}

export interface Headline {
  return_pct: Num
  cagr_pct: Num
  volatility_pct: Num
  sharpe: Num
  sortino: Num
  max_drawdown_pct: Num
  calmar: Num
  trades: number
}

export interface Report extends Omit<Headline, 'trades'> {
  start: number
  end: number
  bars: number
  years: Num
  start_equity: number
  end_equity: Num
  ruined: boolean
  ulcer_index: Num
  var95_pct: Num
  cvar95_pct: Num
  omega: Num
  tail_ratio: Num
  skew: Num
  excess_kurtosis: Num
  best_bar_pct: Num
  worst_bar_pct: Num
  time_in_market_pct: Num
  chance_sharpe_above_0_pct: Num
  trades: Record<string, Num>
  costs: { fees: Num; slippage: Num; financing: Num; total_pct_of_start: Num; turnover_a_year: Num }
  drawdowns: { depth_pct: Num; from: number; lowest: number; recovered: number | null; days: number }[]
  months: { year: number; month: number; return_pct: Num }[]
  calendar_years: { year: number; return_pct: Num }[]
  benchmark: (Headline & {
    beta: Num
    alpha_pct: Num
    correlation: Num
    tracking_error_pct: Num
    information_ratio: Num
    up_capture_pct: Num
    down_capture_pct: Num
  }) | null
}

export interface Curve {
  times: number[]
  equity: Num[]
  benchmark: Num[]
  drawdown_pct: Num[]
  held: Num[]
}

export interface Trade {
  id: string
  long: boolean
  opened: number
  closed: number
  bars: number
  units: number
  entry: number
  exit: number
  pnl: number
  pnl_pct: number
  worst_pct: number
  best_pct: number
  reason: 'signal' | 'stop' | 'target' | 'trail' | 'ruin' | 'open'
}

interface Common {
  ids: string[]
  interval: string
  tested_bars: number
  last_bar_open: boolean
}

type Used = { strategy: { id: string; name: string; params: Record<string, number> } }

export type Backtest = Common & Used & {
  report: Report
  curve: Curve
  trades: Trade[]
  now: { id: string; part: Num; new: boolean }[]
  cost_levels: { times: number; return_pct: Num; sharpe: Num }[]
  chance_timing_is_luck_pct: Num
}

export type Optimised = Common & Used & {
  objective: string
  tried: number
  best: { params: Record<string, number>; score: Num }
  rows: (Headline & { params: Record<string, number>; score: Num })[]
  map: { x: string; y: string; xs: number[]; ys: number[]; scores: Num[][] } | null
  evidence: { sharpe_expected_by_luck: Num; chance_better_than_luck_pct: Num; chance_overfitted_pct: Num; score_of_neighbours: Num }
}

export type WalkForward = Common & Used & {
  tried: number
  windows: { train_from: number; test_from: number; test_to: number; params: Record<string, number>; train: Headline; test: Headline }[]
  windows_won: number
  train_cagr_pct: Num
  test_cagr_pct: Num
  efficiency_pct: Num
  report: Report
  curve: Curve
}

export type MonteCarlo = Common & Used & {
  sims: number
  block: number
  times: number[]
  paths: Num[][]
  return_pct: Num[]
  max_drawdown_pct: Num[]
  chance_of_loss_pct: Num
  chance_of_halving_pct: Num
  real: Headline
}

export type Compared = Common & {
  chance_best_better_than_luck_pct: Num
  benchmark: Headline
  rows: (Headline & { strategy: string; name: string; group: string })[]
}
