import type {
  Candle,
  EconEvent,
  PendingOrder,
  Portfolio,
  Prediction,
  Quote,
  SymbolSearchResult,
  UniverseItem,
} from './types'

const API_BASE = import.meta.env.VITE_API_URL ?? ''

export async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`)
  if (!res.ok) {
    // the backend's own words, where it has any
    const data = await res.json().catch(() => null)
    throw new Error(typeof data?.error === 'string' ? data.error : `${path}: ${res.status}`)
  }
  return res.json() as Promise<T>
}

export const fetchCurrencies = () =>
  getJson<{ currencies: string[] }>('/api/currencies')

export const fetchForexRate = (base: string, quote: string) =>
  getJson<{ base: string; quote: string; rate: number; ts: number }>(
    `/api/forex?base=${encodeURIComponent(base)}&quote=${encodeURIComponent(quote)}`,
  )

export function wsUrl(): string {
  const explicit = import.meta.env.VITE_WS_URL
  if (explicit) return explicit
  const proto = location.protocol === 'https:' ? 'wss' : 'ws'
  return `${proto}://${location.host}/ws`
}

export const fetchHistory = (
  symbol: string,
  group: string,
  range = '6mo',
  interval = '1d',
) =>
  getJson<{ symbol: string; group: string; candles: Candle[] }>(
    `/api/history?symbol=${encodeURIComponent(symbol)}&group=${encodeURIComponent(
      group,
    )}&range=${range}&interval=${interval}`,
  )

export const fetchPredictions = () =>
  getJson<{ enabled: boolean; items: Prediction[] }>('/api/predictions')

export const fetchCalendar = () =>
  getJson<{ ts: number; events: EconEvent[] }>('/api/calendar')

export const fetchSearch = (q: string, group?: string) =>
  getJson<{ results: SymbolSearchResult[] }>(
    `/api/search?q=${encodeURIComponent(q)}${group ? `&group=${encodeURIComponent(group)}` : ''}`,
  )

export const fetchQuote = (symbol: string, group: string) =>
  getJson<Quote>(
    `/api/quote?symbol=${encodeURIComponent(symbol)}&group=${encodeURIComponent(group)}`,
  )

export interface NewPrediction {
  symbol: string
  group: string
  method: string
  verdict: 'bull' | 'bear' | 'neutral'
  confidence: number | null
  price_at: number
  horizon_secs: number
  note?: string | null
}

export async function createPrediction(
  body: NewPrediction,
): Promise<{ id: number; saved: boolean }> {
  const res = await fetch(`${API_BASE}/api/predictions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error ?? `save failed (${res.status})`)
  return data
}

// ---- symbol universe + paper trading ----

export const fetchUniverse = (group: string) =>
  getJson<{ group: string; items: UniverseItem[] }>(
    `/api/universe?group=${encodeURIComponent(group)}`,
  )

export const fetchPortfolio = () => getJson<Portfolio>('/api/trade/portfolio')

async function postJson<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error ?? `${path}: ${res.status}`)
  return data as T
}

export const postDeposit = (amount: number, note?: string) =>
  postJson<{ id: number; amount: number }>('/api/trade/deposit', { amount, note })

export interface NewOrder {
  symbol: string
  group: string
  side: 'buy' | 'sell'
  qty: number
  /** sold at when reached, one cancelling the other; for buys */
  take_profit?: number
  stop_loss?: number
}

export const postOrder = (body: NewOrder) =>
  postJson<{ id: number; symbol: string; side: string; qty: number; price: number; total: number }>(
    '/api/trade/order',
    body,
  )

export const postPendingOrder = (body: NewOrder & { type: 'limit' | 'stop'; price: number }) =>
  postJson<PendingOrder>('/api/trade/orders', body)

export const fetchOrders = () => getJson<{ items: PendingOrder[] }>('/api/trade/orders')

export async function cancelOrder(id: number): Promise<void> {
  const res = await fetch(`${API_BASE}/api/trade/orders/${id}`, { method: 'DELETE' })
  if (!res.ok) {
    const data = await res.json().catch(() => ({}))
    throw new Error(data.error ?? `cancel failed (${res.status})`)
  }
}
