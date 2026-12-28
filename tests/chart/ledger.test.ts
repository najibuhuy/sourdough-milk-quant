import { afterEach, expect, test } from 'bun:test'
import { positionOf, readLevel, sendTicket, tradeName, type Ticket } from '../../src/chart/ledger'
import { marketIdOf } from '../../src/chart/workspace'

const real = globalThis.fetch
const sent: { path: string; body: Record<string, unknown> }[] = []
const serve = () => {
  sent.length = 0
  globalThis.fetch = (async (path: string, init?: RequestInit) => {
    if (init?.method === 'POST') sent.push({ path, body: JSON.parse(String(init.body)) })
    return Response.json({ id: 1, symbol: 'X', side: 'buy', qty: 1, price: 100, total: 100, enabled: false, positions: [] })
  }) as unknown as typeof fetch
}
afterEach(() => {
  globalThis.fetch = real
})

const ticket = (t: Partial<Ticket> = {}): Ticket => ({ side: 'buy', type: 'market', qty: 1, price: '', target: '', stop: '', ...t })

test('a market and the account name each other', () => {
  for (const id of ['BINANCE:BTCUSDT', 'US:AAPL', 'IDX:BBCA', 'CMD:XAUUSD']) {
    const n = tradeName(id)
    expect(n && marketIdOf(n.group, n.symbol)).toBe(id)
  }
  // a perpetual is another market than the spot of its name
  for (const id of ['BINANCE:BTCUSDT.P', 'BYBIT:BTCUSDT', 'IDX:COMPOSITE', 'TSE:7203', 'CME:ES']) expect(tradeName(id)).toBeNull()
  expect(tradeName('US:SPX', 'index')).toBeNull()
})

test('only what is held counts as a position', () => {
  const p = (qty: number) => ({ symbol: 'BBCA.JK', group: 'idx', qty, avg_cost: 1, price: 1, market_value: 1, pnl: 0, pnl_pct: 0 })
  const pf = (qty: number) => ({ enabled: true, cash: 0, equity: 0, positions: [p(qty)], ledger: [] })
  expect(positionOf(pf(3), 'IDX:BBCA')?.qty).toBe(3)
  expect(positionOf(pf(0), 'IDX:BBCA')).toBeUndefined()
  expect(positionOf(pf(3), 'US:BBCA')).toBeUndefined()
})

test('a level is a price or a percentage', () => {
  expect(readLevel('', 100, 1)).toBeNull()
  expect(readLevel('95', 100, -1)).toBe(95)
  expect(readLevel(' 2 % ', 100, -1)).toBe(98)
  expect(readLevel('2.5%', 200, 1)).toBe(205)
  for (const t of ['x', '-5', '0', '100%']) expect(readLevel(t, 100, -1)).toBeNaN()
})

test('orders are sent as typed', async () => {
  serve()
  await sendTicket('US:AAPL', 'stock', 100, ticket({ qty: 2, target: '10%', stop: '95' }))
  expect(sent.pop()).toEqual({ path: '/api/trade/order', body: { symbol: 'AAPL', group: 'us', side: 'buy', qty: 2, take_profit: 110, stop_loss: 95 } })
  // the exits of a waiting order are counted from its price, not the present one
  await sendTicket('US:AAPL', 'stock', 100, ticket({ type: 'limit', price: '80', stop: '50%' }))
  expect(sent.pop()).toEqual({ path: '/api/trade/orders', body: { symbol: 'AAPL', group: 'us', side: 'buy', qty: 1, type: 'limit', price: 80, stop_loss: 40 } })
  // a sale opens nothing that would need them
  await sendTicket('US:AAPL', 'stock', 100, ticket({ side: 'sell', target: '110', stop: '90' }))
  expect(sent.pop()?.body).toEqual({ symbol: 'AAPL', group: 'us', side: 'sell', qty: 1 })
})

test('what makes no sense is not sent', async () => {
  serve()
  const bad: [Partial<Ticket>, number, string][] = [
    [{ qty: 0 }, 100, 'size'], [{ qty: NaN }, 100, 'size'], [{}, 0, 'no price'], [{ type: 'limit' }, 100, 'price to wait for'],
    [{ target: '90' }, 100, 'target'], [{ target: 'abc' }, 100, 'target'], [{ stop: '110' }, 100, 'stop'], [{ stop: 'abc' }, 100, 'stop'],
  ]
  for (const [t, last, why] of bad) expect(sendTicket('US:AAPL', 'stock', last, ticket(t))).rejects.toThrow(why)
  expect(sendTicket('TSE:7203', 'stock', 100, ticket())).rejects.toThrow('does not trade')
  await new Promise((r) => setTimeout(r, 5))
  expect(sent).toEqual([])
})
