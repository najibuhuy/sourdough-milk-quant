// Ported, by way of OpenBar's micro.go (MIT, (c) 2026 margbug01), from
// https://github.com/zadescoxp/order-flow-screener (Apache-2.0, commit
// d65197f), lib/engine/microstructure.ts. Rewritten and changed.

/** Two guesses at who is holding a price, from the trades and the book as
 *  they stream. Absorption: heavy one-sided trading at one price that does
 *  not move the price through it. Iceberg: a level that keeps refilling after
 *  more than it showed has traded against it. */

export type Trade = [ts: number, price: number, qty: number, side: 1 | -1]
export interface Top {
  bids: [number, number][]
  asks: [number, number][]
}

export interface MicroEvent {
  kind: 'absorption' | 'iceberg'
  /** the bid held (buyers absorbed the selling), else the offer */
  bid: boolean
  price: number
  start: number
  end: number
  volume: number
  /** against the average window's volume, or what the level first showed */
  ratio: number
  shown: number
}

const WINDOW = 10_000
/** the price may trade this many rows through the one that holds */
const SLACK = 1
const WARMUP = 6
const WINDOWS_KEPT = 30

interface Win {
  start: number
  buy: Map<number, number>
  sell: Map<number, number>
  bought: number
  sold: number
  hi: number
  lo: number
  close: number
}

export class Absorption {
  private w: Win | null = null
  private totals: number[] = []

  onTrade([ts, price, qty, side]: Trade, row: number): MicroEvent[] {
    const start = ts - (ts % WINDOW)
    let out: MicroEvent[] = []
    if (this.w && start > this.w.start) {
      out = this.close(this.w, row)
      this.w = null
    }
    const w = (this.w ??= { start, buy: new Map(), sell: new Map(), bought: 0, sold: 0, hi: -Infinity, lo: Infinity, close: 0 })
    const k = Math.round(price / row)
    const by = side > 0 ? w.buy : w.sell
    by.set(k, (by.get(k) ?? 0) + qty)
    if (side > 0) w.bought += qty
    else w.sold += qty
    w.hi = Math.max(w.hi, k)
    w.lo = Math.min(w.lo, k)
    w.close = k
    return out
  }

  private close(w: Win, row: number): MicroEvent[] {
    const ready = this.totals.length >= WARMUP
    const mean = this.totals.reduce((s, v) => s + v, 0) / (this.totals.length || 1)
    this.totals.push(w.bought + w.sold)
    if (this.totals.length > WINDOWS_KEPT) this.totals.shift()
    if (!ready || mean <= 0) return []
    const out: MicroEvent[] = []
    const add = (bid: boolean, k: number, volume: number) =>
      out.push({ kind: 'absorption', bid, price: k * row, start: w.start, end: w.start + WINDOW, volume, ratio: volume / mean, shown: 0 })
    // sellers hitting one bid while the price holds at or above it
    for (const [k, v] of w.sell) if (v >= mean && v >= w.sold / 2 && w.lo >= k - SLACK && w.close >= k) add(true, k, v)
    // buyers lifting one offer while it holds at or below it
    for (const [k, v] of w.buy) if (v >= mean && v >= w.bought / 2 && w.hi <= k + SLACK && w.close <= k) add(false, k, v)
    return out
  }
}

interface Watched {
  bid: boolean
  price: number
  first: number
  last: number
  shown0: number
  shown: number
  traded: number
  refills: number
}

const sizeAt = (levels: [number, number][], price: number) => levels.find((l) => l[0] === price)?.[1] ?? 0

/** What a level must do to count as an iceberg. */
const TRADED = 1.5 // times what it first showed
const REFILL = 0.5 // of it still on show
const IDLE = 3_000
const LONGEST = 30_000
const PRINTS = 10 // average trades traded
const LEAST_SHOWN = 1 // average trade on show at first

export class Icebergs {
  private at = new Map<string, Watched>()

  /** Counts a trade into the level it hit, the book as it was last. */
  onTrade([ts, price, qty, side]: Trade, top: Top) {
    const bid = side < 0
    const key = `${bid}|${price}`
    let c = this.at.get(key)
    if (!c) {
      const shown = sizeAt(bid ? top.bids : top.asks, price)
      if (shown <= 0) return
      c = { bid, price, first: ts, last: ts, shown0: shown, shown, traded: 0, refills: 0 }
      this.at.set(key, c)
    }
    c.traded += qty
    c.last = ts
  }

  onBook(top: Top) {
    for (const c of this.at.values()) {
      const size = sizeAt(c.bid ? top.bids : top.asks, c.price)
      if (size > c.shown) c.refills++
      c.shown = size
    }
  }

  /** Confirms or drops the levels done with: idle a while, or watched long
   *  enough. `mean` is the average trade. */
  settle(now: number, mean: number): MicroEvent[] {
    const out: MicroEvent[] = []
    for (const [key, c] of this.at) {
      if (now - c.last < IDLE && now - c.first < LONGEST) continue
      this.at.delete(key)
      if (
        c.traded < PRINTS * mean || c.shown0 < LEAST_SHOWN * mean || c.traded < c.shown0 * TRADED ||
        c.shown < c.shown0 * REFILL || c.refills === 0
      ) continue
      out.push({ kind: 'iceberg', bid: c.bid, price: c.price, start: c.first, end: c.last, volume: c.traded, ratio: c.traded / c.shown0, shown: c.shown0 })
    }
    return out
  }
}
