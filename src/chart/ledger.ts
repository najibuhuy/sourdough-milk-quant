import { cancelOrder, fetchOrders, fetchPortfolio, postOrder, postPendingOrder } from '../lib/api'
import type { PendingOrder, Portfolio, TradePosition } from '../lib/types'
import { createStore } from '../lib/tinyStore'
import { marketIdOf } from './workspace'

/** The paper account of the Trade page, for the charts: what it holds and
 *  waits for, followed while the paper bar is open. Simulated money, kept by
 *  the backend. */

export const ledger = createStore<{ pf: Portfolio | null; orders: PendingOrder[]; error: string | null }>({
  pf: null, orders: [], error: null,
})

/** How the account names a market; null when it does not trade it. */
export function tradeName(id: string, type = ''): { symbol: string; group: string } | null {
  const [ex, code = ''] = id.split(':')
  if (type === 'index' || id === 'IDX:COMPOSITE') return null
  if (ex === 'BINANCE' && !code.endsWith('.P')) return { symbol: code, group: 'crypto' }
  if (ex === 'US') return { symbol: code, group: 'us' }
  if (ex === 'IDX') return { symbol: `${code}.JK`, group: 'idx' }
  if (ex === 'CMD') return { symbol: code, group: 'commodity' }
  return null
}

export const positionOf = (pf: Portfolio | null, id: string): TradePosition | undefined =>
  pf?.positions.find((p) => p.qty > 0 && marketIdOf(p.group, p.symbol) === id)

export const waitingOf = (orders: PendingOrder[], id: string) =>
  orders.filter((o) => o.status === 'pending' && marketIdOf(o.group, o.symbol) === id)

let asked = 0
export async function loadLedger(): Promise<void> {
  const mine = ++asked
  try {
    const pf = await fetchPortfolio()
    const orders = pf.enabled ? (await fetchOrders()).items : []
    // an answer from before an order must not undo what came after it
    if (mine === asked) ledger.set({ pf, orders, error: null })
  } catch (e) {
    if (mine === asked) ledger.set({ error: e instanceof Error ? e.message : String(e) })
  }
}

/** Keeps the account fresh until the returned function is called. */
export function followLedger(): () => void {
  void loadLedger()
  const timer = setInterval(() => void loadLedger(), 10_000)
  return () => clearInterval(timer)
}

/** A price as typed: itself, or a percentage from `from` when it ends in %.
 *  Null for none, NaN for what is neither. */
export function readLevel(text: string, from: number, dir: 1 | -1): number | null {
  const t = text.trim()
  if (!t) return null
  const m = /^(\d*\.?\d+)\s*%$/.exec(t)
  // 2.5% over 200 is 205, not 204.99999999999997
  const v = m ? Number((from * (1 + (dir * Number(m[1])) / 100)).toPrecision(12)) : Number(t)
  return v > 0 ? v : NaN
}

export interface Ticket {
  side: 'buy' | 'sell'
  type: 'market' | 'limit' | 'stop'
  qty: number
  /** what a limit or stop order waits for */
  price: string
  target: string
  stop: string
}

/** Sends an order for `id`, whose price is now `last`; says what came of it. */
export async function sendTicket(id: string, type: string, last: number, t: Ticket): Promise<string> {
  const name = tradeName(id, type)
  if (!name) throw new Error('The paper account does not trade this market')
  if (!(t.qty > 0)) throw new Error('The size must be above 0')
  const at = t.type === 'market' ? last : Number(t.price)
  if (!(at > 0)) throw new Error(t.type === 'market' ? 'There is no price yet' : 'Give the price to wait for')
  const body: Parameters<typeof postOrder>[0] = { ...name, side: t.side, qty: t.qty }
  if (t.side === 'buy') {
    // exits belong to what a buy opens; the account sells only what it holds
    const [target, stop] = [readLevel(t.target, at, 1), readLevel(t.stop, at, -1)]
    if (target !== null && !(target > at)) throw new Error('The target must be above the price')
    if (stop !== null && !(stop < at)) throw new Error('The stop must be below the price')
    if (target !== null) body.take_profit = target
    if (stop !== null) body.stop_loss = stop
  }
  try {
    if (t.type === 'market') {
      const r = await postOrder(body)
      return `${t.side === 'buy' ? 'Bought' : 'Sold'} ${r.qty} ${r.symbol} at ${r.price}`
    }
    const r = await postPendingOrder({ ...body, type: t.type, price: at })
    return `Waiting to ${r.side} ${r.qty} ${r.symbol} at ${r.price}`
  } finally {
    void loadLedger()
  }
}

export async function dropOrder(id: number): Promise<void> {
  try {
    await cancelOrder(id)
  } finally {
    void loadLedger()
  }
}
