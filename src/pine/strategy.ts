// Pine Script engine, a TypeScript port of OpenBar's work/pine.
// MIT License, Copyright (c) 2026 margbug01. See LICENSE-OpenBar.

// strategy() and strategy.*: the broker a strategy's orders go to on past
// bars. Orders placed on a bar fill from the next bar's open on. Within a bar
// the price goes as on TradingView, from the open to the nearer of the high
// and the low, to the other, and to the close; an exit on the bar its position
// was opened in is held only against what came after the fill.

import {
  given, isNaX, kFloat, konstX, kStr, naRef, numX, setNewStrategy, strX, textX, voidX,
  type Cx, type Machine, type NumFn, type StrFn,
} from './core'
import { declareScript, fixedNum, fixedText } from './decl'
import { bad } from './err'
import { nan, round, truth } from './num'
import { builtinFuncs, builtinVars, need, type Bfn } from './registry'

export interface StrategyConfig {
  initialCapital: number
  /** 'percent_of_equity', 'fixed' or 'cash' */
  qtyType: string
  qtyValue: number
  /** 'percent', 'cash_per_order' or 'cash_per_contract' */
  commissionType: string
  commissionValue: number
  /** in minticks */
  slippage: number
  pyramiding: number
  processOnClose: boolean
  currency: string
}

/** One completed round trip. */
export interface Trade {
  entryId: string
  exitId: string
  /** 1 long, -1 short */
  side: number
  qty: number
  entryBar: number
  exitBar: number
  entryTime: number
  exitTime: number
  entry: number
  exit: number
  fee: number
  pnl: number
  returnPct: number
  cumEquity: number
  /** the most it was up and down, before commission */
  runup: number
  drawdown: number
}

/** An entry or exit fill, on the bar it happened. */
export interface Signal {
  bar: number
  entry: boolean
  id: string
  side: number
  price: number
  qty: number
  comment: string
}

/** What a run of a strategy came to. */
export interface StrategyResult {
  initialCapital: number
  equity: number
  cash: number
  netProfit: number
  netProfitPct: number
  grossProfit: number
  grossLoss: number
  totalTrades: number
  winningTrades: number
  losingTrades: number
  winRate: number
  profitFactor: number
  maxDrawdown: number
  maxDrawdownPct: number
  sharpe: number
  sortino: number
  avgTrade: number
  avgWin: number
  avgLoss: number
  posSide: number
  posSize: number
  posAvgPrice: number
  posEntryBar: number
  posEntryId: string
  /** the last bar it was worked out on, -1 for none */
  lastBar: number
}

const ordEntry = 0
const ordClose = 1
const ordCloseAll = 2

/** An order waiting for a bar. Never changed, only replaced. */
interface Pending {
  kind: number
  id: string
  side: number
  qty: number
  qtyPct: number
  limit: number
  stop: number
  oca: string
  ocaType: string
  comment: string
  placedBar: number
}

interface Exit {
  id: string
  fromEntry: string
  qty: number
  qtyPct: number
  profit: number
  limit: number
  loss: number
  stop: number
  trailPrice: number
  trailPoints: number
  trailOffset: number
  trailActive: boolean
  trailExtreme: number
  trailStop: number
  comment: string
  commentProfit: string
  commentLoss: string
  commentTrail: string
  placedBar: number
}

interface Bar {
  T: number
  O: number
  H: number
  L: number
  C: number
}

export interface Lot {
  entryId: string
  qty: number
  entryPrice: number
  entryFee: number
  entryBar: number
  entryTime: number
  /** what was left of entryBar once the lot was bought within it, null when it
   *  was bought at the open */
  rest: Bar | null
  /** the best and the worst price it has seen */
  best: number
  worst: number
}

function validPrice(p: number): boolean {
  return p > 0 && p < Infinity
}

/** Where along its way through the bar, as a distance, the price comes to each
 *  of levels in turn. */
function reach(bar: Bar, levels: number[]): number {
  const path = bar.H - bar.O < bar.O - bar.L ? [bar.H, bar.L, bar.C] : [bar.L, bar.H, bar.C]
  let at = bar.O
  let gone = 0
  for (const level of levels) {
    while (path.length > 1 && (level < Math.min(at, path[0]) || level > Math.max(at, path[0]))) {
      gone += Math.abs(path[0] - at)
      at = path.shift()!
    }
    gone += Math.abs(level - at)
    at = level
  }
  return gone
}

/** What is left of bar once its price has come to each of levels in turn: from
 *  the last of them on, as a bar opening there. */
function restOf(bar: Bar, levels: number[]): Bar {
  const path = bar.H - bar.O < bar.O - bar.L ? [bar.H, bar.L, bar.C] : [bar.L, bar.H, bar.C]
  let at = bar.O
  for (const level of levels) {
    while (path.length > 1 && (level < Math.min(at, path[0]) || level > Math.max(at, path[0]))) at = path.shift()!
    at = level
  }
  return { T: bar.T, O: at, H: Math.max(at, ...path), L: Math.min(at, ...path), C: bar.C }
}

const maxOrders = 20_000

export class StrategyState {
  cfg: StrategyConfig
  cash: number
  grossProfit = 0
  grossLoss = 0
  winningTrades = 0
  losingTrades = 0
  posSide = 0
  posQty = 0
  posAvgPrice = 0
  posEntryFee = 0
  lots: Lot[] = []
  private pending: Pending[] = []
  private exits: Exit[] = []
  /** Appended to only: of what a checkpoint shares, the first tradeCount and
   *  signalCount are its. */
  trades: Trade[] = []
  signals: Signal[] = []
  private tradeCount = 0
  private signalCount = 0
  /** by bar */
  equityCurve = new Float64Array(0)
  posSizeHist = new Float64Array(0)
  private sumPnL = 0
  private returnSum = 0
  private returnSquares = 0
  private downSquares = 0
  private returnCount = 0
  private peakEquity: number
  private maxDD = 0
  private maxDDPct = 0

  constructor(cfg: StrategyConfig) {
    this.cfg = cfg
    this.cash = cfg.initialCapital
    this.peakEquity = cfg.initialCapital
  }

  /** The state as it is now, for the newest bar to run from again. */
  checkpoint(): StrategyState {
    const out = Object.assign(new StrategyState(this.cfg), this)
    this.trades.length = Math.min(this.trades.length, this.tradeCount)
    this.signals.length = Math.min(this.signals.length, this.signalCount)
    out.lots = this.lots.map((l) => ({ ...l }))
    out.pending = this.pending.slice()
    out.exits = this.exits.map((e) => ({ ...e }))
    return out
  }

  /** Makes room for n bars. */
  room(n: number) {
    if (this.equityCurve.length >= n) return
    const size = n + (n >> 2) + 64
    const a = new Float64Array(size)
    a.set(this.equityCurve)
    this.equityCurve = a
    const b = new Float64Array(size)
    b.set(this.posSizeHist)
    this.posSizeHist = b
  }

  private fee(price: number, qty: number): number {
    const { commissionValue: v, commissionType } = this.cfg
    if (v <= 0 || qty <= 0 || !validPrice(price)) return 0
    if (commissionType === 'cash_per_order') return v
    if (commissionType === 'cash_per_contract') return qty * v
    return price * qty * (v / 100)
  }

  /** the most the equity has fallen from its peak, an amount */
  get maxDrawdown(): number {
    return this.maxDD
  }

  openProfit(mark: number): number {
    if (this.posSide === 0 || !validPrice(mark)) return 0
    return (mark - this.posAvgPrice) * this.posSide * this.posQty - this.posEntryFee
  }

  equity(mark: number): number {
    return this.cash + this.openProfit(mark)
  }

  private slip(price: number, buy: boolean, tick: number): number {
    if (this.cfg.slippage <= 0 || tick <= 0) return price
    const slip = this.cfg.slippage * tick
    return buy ? price + slip : Math.max(price - slip, tick)
  }

  private defaultQty(price: number): number {
    if (!validPrice(price)) return 0
    const { qtyType, qtyValue } = this.cfg
    if (qtyType === 'fixed') return qtyValue
    if (qtyType === 'cash') return qtyValue / price
    return (Math.max(this.equity(price), 0) * (qtyValue / 100)) / price
  }

  private syncPos() {
    const { lots } = this
    if (lots.length === 0) {
      this.posSide = 0
      this.posQty = 0
      this.posAvgPrice = 0
      this.posEntryFee = 0
      return
    }
    let qty = 0
    let cost = 0
    let fee = 0
    for (const lot of lots) {
      qty += lot.qty
      cost += lot.entryPrice * lot.qty
      fee += lot.entryFee
    }
    this.posQty = qty
    this.posAvgPrice = lots.length === 1 ? lots[0].entryPrice : qty > 0 ? cost / qty : 0
    this.posEntryFee = fee
  }

  /** The size and the average price of the lots entryId bought, '' for all. */
  private matched(entryId: string): { qty: number; price: number } | null {
    if (this.posSide === 0) return null
    let qty = 0
    let cost = 0
    let first = 0
    let count = 0
    for (const lot of this.lots) {
      if (entryId !== '' && lot.entryId !== entryId) continue
      if (count === 0) first = lot.entryPrice
      qty += lot.qty
      cost += lot.entryPrice * lot.qty
      count++
    }
    if (count === 0 || qty <= 0) return null
    return { qty, price: count === 1 ? first : cost / qty }
  }

  private hasPendingEntry(id: string): boolean {
    return id !== '' && this.pending.some((o) => o.kind === ordEntry && o.id === id && o.side !== 0)
  }

  private pruneExitsForEntry(entryId: string) {
    if (entryId === '' || this.lots.some((l) => l.entryId === entryId) || this.hasPendingEntry(entryId)) return
    this.exits = this.exits.filter((e) => e.fromEntry !== entryId)
  }

  private pruneExitsForFlat(keepEntry: string, placedBar: number) {
    this.exits = this.exits.filter(
      (e) =>
        (keepEntry !== '' && (e.fromEntry === keepEntry || (e.fromEntry === '' && e.placedBar === placedBar))) || this.hasPendingEntry(e.fromEntry),
    )
  }

  /** Adds a lot and reports whether it did: an entry past the pyramiding
   *  limit, or against an open position, changes nothing. */
  private openPosition(side: number, qty: number, price: number, i: number, t: number, id: string): boolean {
    if (!validPrice(price) || !(qty > 0 && qty < Infinity)) return false
    if (this.posSide !== 0 && this.posSide !== side) return false
    if (this.posSide === side && this.lots.length >= Math.max(this.cfg.pyramiding, 1)) return false
    this.posSide = side
    this.lots.push({
      entryId: id, qty, entryPrice: price, entryFee: this.fee(price, qty), entryBar: i, entryTime: t, rest: null, best: price, worst: price,
    })
    this.syncPos()
    return true
  }

  private closeLots(entryId: string, closeQty: number, price: number, i: number, t: number, exitId: string): boolean {
    if (!validPrice(price)) return false
    const all = this.matched(entryId)
    if (all === null) return false
    const target = closeQty > 0 && closeQty <= all.qty ? closeQty : all.qty
    const orderFee = this.fee(price, target)
    const side = this.posSide
    let rem = target
    let closed = false
    const kept: Lot[] = []
    for (const lot of this.lots) {
      if ((entryId !== '' && lot.entryId !== entryId) || rem <= 1e-12) {
        kept.push(lot)
        continue
      }
      let take = Math.min(lot.qty, rem)
      const full = lot.qty - take <= 1e-12
      if (full) take = lot.qty
      const entryFee = lot.entryFee * (full ? 1 : take / lot.qty)
      const exitFee = this.cfg.commissionType === 'cash_per_order' && take < target ? orderFee * (take / target) : this.fee(price, take)
      const fee = entryFee + exitFee
      const gross = (price - lot.entryPrice) * side * take
      const pnl = gross - fee
      const notional = lot.entryPrice * take
      this.cash += pnl
      this.sumPnL += pnl
      if (pnl > 0) {
        this.winningTrades++
        this.grossProfit += pnl
      } else if (pnl < 0) {
        this.losingTrades++
        this.grossLoss += -pnl
      }
      const best = side > 0 ? Math.max(lot.best, price) : Math.min(lot.best, price)
      const worst = side > 0 ? Math.min(lot.worst, price) : Math.max(lot.worst, price)
      this.trades.push({
        entryId: lot.entryId, exitId, side, qty: take, entryBar: lot.entryBar, exitBar: i, entryTime: lot.entryTime, exitTime: t,
        entry: lot.entryPrice, exit: price, fee, pnl, returnPct: notional > 0 ? (pnl / notional) * 100 : 0, cumEquity: this.cash,
        runup: (best - lot.entryPrice) * side * take, drawdown: (lot.entryPrice - worst) * side * take,
      })
      this.tradeCount = this.trades.length
      rem -= take
      closed = true
      if (!full) kept.push({ ...lot, qty: lot.qty - take, entryFee: lot.entryFee - entryFee })
    }
    this.lots = kept
    if (closed) this.signal({ bar: i, entry: false, id: exitId, side, price, qty: target, comment: exitId })
    this.syncPos()
    return closed
  }

  private signal(s: Signal) {
    this.signals.push(s)
    this.signalCount = this.signals.length
  }

  // ---- orders

  queueEntry(m: Machine, ord: Pending) {
    const at = this.pending.findIndex((o) => o.kind === ordEntry && o.id === ord.id)
    if (at >= 0) this.pending[at] = ord
    else this.queue(m, ord)
  }

  private queue(m: Machine, ord: Pending) {
    if (this.pending.length >= maxOrders) m.fail(`The strategy has more than ${maxOrders} orders waiting, so it was stopped`)
    this.pending.push(ord)
  }

  queueClose(m: Machine, id: string, comment: string, qty: number, qtyPct: number, immediate: boolean, all: boolean) {
    const { i } = m
    if (immediate) {
      if (i >= m.env.tradeFrom && i < m.env.tradeTo) this.execClose(id, comment, qty, qtyPct, i, m.T[i], m.C[i], m.tick())
      return
    }
    this.queue(m, {
      kind: all ? ordCloseAll : ordClose, id, side: 0, qty, qtyPct, limit: nan, stop: nan, oca: '', ocaType: '', comment, placedBar: i,
    })
  }

  private execClose(id: string, comment: string, qty: number, qtyPct: number, i: number, t: number, price: number, tick: number) {
    const all = this.matched(id)
    if (all === null) return
    let close = all.qty
    if (qty > 0) close = Math.min(qty, all.qty)
    else if (qtyPct > 0) close = (all.qty * Math.min(qtyPct, 100)) / 100
    this.closeLots(id, close, this.slip(price, this.posSide < 0, tick), i, t, comment || id || 'Close')
    if (this.posSide === 0) this.pruneExitsForFlat('', -1)
    else if (id !== '') this.pruneExitsForEntry(id)
  }

  registerExit(m: Machine, ex: Exit) {
    const at = this.exits.findIndex((e) => e.id === ex.id)
    if (at < 0) {
      if (this.exits.length >= maxOrders) m.fail(`The strategy has more than ${maxOrders} exits waiting, so it was stopped`)
      this.exits.push(ex)
      return
    }
    // What the trailing stop of the same exit id has followed stays.
    const old = this.exits[at]
    ex.trailActive = old.trailActive
    ex.trailExtreme = old.trailExtreme
    ex.trailStop = old.trailStop
    this.exits[at] = ex
  }

  cancel(id: string) {
    this.pending = this.pending.filter((o) => o.id !== id)
    this.exits = this.exits.filter((e) => e.id !== id)
  }

  cancelAll() {
    this.pending = []
    this.exits = []
  }

  /** Fills ord, and gives how much it bought or sold: 0 when it could not. */
  private fillEntry(ord: Pending, at: number, i: number, t: number, tick: number): number {
    const price = this.slip(at, ord.side > 0, tick)
    if (!validPrice(price)) return 0
    let done = 0
    if (this.posSide === -ord.side) {
      done = this.posQty
      this.closeLots('', this.posQty, price, i, t, ord.comment || ord.id)
      this.pruneExitsForFlat(ord.id, ord.placedBar)
    }
    const qty = ord.qty > 0 ? ord.qty : this.defaultQty(price)
    if (!this.openPosition(ord.side, qty, price, i, t, ord.id)) return done
    this.signal({ bar: i, entry: true, id: ord.id, side: ord.side, price, qty, comment: ord.comment })
    return done + qty
  }

  /** Fills ord at price within bar i, once the price has come by way of via.
   *  What came before is no part of the bar its exits are held against. */
  private fillWithin(ord: Pending, price: number, i: number, bar: Bar, tick: number, via: number[]): number {
    const qty = this.fillEntry(ord, price, i, bar.T, tick)
    const lot = this.lots.at(-1)
    if (lot && price !== bar.O && lot.entryBar === i && lot.entryId === ord.id) lot.rest = restOf(bar, [...via, price])
    return qty
  }

  /** What of bar i an exit from entryId is held against: what was left of it
   *  when the lots it closes were bought within it. */
  private exitBar(entryId: string, i: number, bar: Bar): Bar {
    let rest = bar
    for (const lot of this.lots) {
      if (entryId !== '' && lot.entryId !== entryId) continue
      if (lot.rest === null || lot.entryBar !== i) return bar
      rest = lot.rest
    }
    return rest
  }

  /** Where the entry order ord fills on bar: the price, and the levels the bar
   *  came by before it; null when it does not. */
  private touch(ord: Pending, bar: Bar): { price: number; via: number[] } | null {
    const hasLimit = validPrice(ord.limit)
    const hasStop = validPrice(ord.stop)
    const buy = ord.side > 0
    if (!hasLimit && !hasStop) return { price: bar.O, via: [] }
    if (!hasStop) {
      if (buy ? bar.L <= ord.limit : bar.H >= ord.limit) return { price: buy ? Math.min(bar.O, ord.limit) : Math.max(bar.O, ord.limit), via: [] }
      return null
    }
    if (!hasLimit) {
      if (buy ? bar.H >= ord.stop : bar.L <= ord.stop) return { price: buy ? Math.max(bar.O, ord.stop) : Math.min(bar.O, ord.stop), via: [] }
      return null
    }
    // Stop-limit: triggered by the stop, filled at the limit if the bar gets to it.
    if (buy ? bar.H >= ord.stop && bar.L <= ord.limit : bar.L <= ord.stop && bar.H >= ord.limit) {
      const via = buy ? Math.max(bar.O, ord.stop) : Math.min(bar.O, ord.stop)
      return { price: buy ? Math.min(via, ord.limit) : Math.max(via, ord.limit), via: [via] }
    }
    return null
  }

  /** The orders waiting, those of an OCA group in the order the bar's price
   *  comes to them. */
  private inOrder(bar: Bar): Pending[] {
    const grouped = this.pending.filter((o) => o.oca !== '')
    if (grouped.length < 2) return this.pending
    const at = new Map<Pending, number>()
    for (const o of grouped) {
      const hit = this.touch(o, bar)
      at.set(o, hit === null ? Infinity : hit.price === bar.O ? 0 : reach(bar, [...hit.via, hit.price]))
    }
    const out = this.pending.slice()
    for (const oca of new Set(grouped.map((o) => o.oca))) {
      const places = out.flatMap((o, i) => (o.oca === oca ? [i] : []))
      const sorted = places.map((i) => out[i]).sort((a, b) => (at.get(a)! === at.get(b)! ? 0 : at.get(a)! - at.get(b)!))
      places.forEach((i, k) => (out[i] = sorted[k]))
    }
    return out
  }

  /** Cancels or cuts the other orders of ord's OCA group among those from from
   *  to to, qty of it filled. A side of 0 marks one that is gone. */
  private filledOca(ord: Pending, qty: number, orders: Pending[], from: number, to: number) {
    if (ord.oca === '' || qty <= 0) return
    for (let k = from; k < to; k++) {
      const o = orders[k]
      if (o.kind !== ordEntry || o.oca !== ord.oca || o.side === 0) continue
      if (ord.ocaType === 'cancel' || !(o.qty > qty)) orders[k] = { ...o, side: 0 }
      else orders[k] = { ...o, qty: o.qty - qty }
    }
  }

  beforeBar(m: Machine, i: number) {
    if (this.pending.length === 0 && (this.posSide === 0 || this.exits.length === 0)) return
    const bar: Bar = { T: m.T[i], O: m.O[i], H: m.H[i], L: m.L[i], C: m.C[i] }
    const tick = m.tick()
    m.budget.spend(this.pending.length + this.exits.length)
    // 1. The orders placed on earlier bars.
    if (this.pending.length > 0) {
      const orders = (this.pending = this.inOrder(bar))
      let kept = 0
      // Those kept move to the front of the same list, which hasPendingEntry
      // reads as it goes.
      for (let k = 0; k < orders.length; k++) {
        const ord = orders[k]
        if (ord.placedBar >= i) {
          orders[kept++] = ord
          continue
        }
        if (ord.kind === ordClose) this.execClose(ord.id, ord.comment, ord.qty, ord.qtyPct, i, bar.T, bar.O, tick)
        else if (ord.kind === ordCloseAll) this.execClose('', ord.comment, nan, nan, i, bar.T, bar.O, tick)
        else {
          if (ord.side === 0) continue // its OCA group filled
          const hit = this.touch(ord, bar)
          if (hit === null) {
            orders[kept++] = ord
            continue
          }
          const market = !validPrice(ord.limit) && !validPrice(ord.stop)
          const qty = market ? this.fillEntry(ord, hit.price, i, bar.T, tick) : this.fillWithin(ord, hit.price, i, bar, tick, hit.via)
          this.filledOca(ord, qty, orders, 0, kept)
          this.filledOca(ord, qty, orders, k + 1, orders.length)
        }
      }
      orders.length = kept
      if (orders.some((o) => o.kind === ordEntry && o.side === 0)) this.pending = orders.filter((o) => o.kind !== ordEntry || o.side !== 0)
    }

    // 2. The stops, limits and trailing stops of strategy.exit.
    if (this.posSide === 0 || this.exits.length === 0) return
    const kept: Exit[] = []
    const closed: string[] = []
    for (const ex of this.exits) {
      if (this.posSide === 0) {
        if (this.hasPendingEntry(ex.fromEntry)) kept.push(ex)
        continue
      }
      const all = this.matched(ex.fromEntry)
      if (all === null) {
        kept.push(ex)
        continue
      }
      const fill = this.exitFill(ex, all.price, this.exitBar(ex.fromEntry, i, bar), tick)
      if (fill === null) {
        kept.push(ex)
        continue
      }
      let close = all.qty
      if (ex.qty > 0) close = Math.min(ex.qty, all.qty)
      else if (ex.qtyPct > 0) close = (all.qty * Math.min(ex.qtyPct, 100)) / 100
      if (this.closeLots(ex.fromEntry, close, fill.price, i, bar.T, fill.reason) && ex.fromEntry !== '') closed.push(ex.fromEntry)
    }
    this.exits = kept
    if (this.posSide === 0) this.pruneExitsForFlat('', -1)
    else for (const id of closed) this.pruneExitsForEntry(id)
  }

  /** Where ex closes on bar, null when it does not. The stop is held against
   *  the bar before the limit: which came first within it is not known. */
  private exitFill(ex: Exit, ref: number, bar: Bar, tick: number): { price: number; reason: string } | null {
    const side = this.posSide
    const long = side > 0
    let stop = ex.stop
    if (!validPrice(stop) && ex.loss > 0) stop = ref - side * ex.loss * tick
    let limit = ex.limit
    if (!validPrice(limit) && ex.profit > 0) limit = ref + side * ex.profit * tick

    let trail = nan
    if (ex.trailOffset > 0) {
      const off = ex.trailOffset * tick
      const far = long ? bar.H : bar.L
      if (!ex.trailActive) {
        let act = ref
        if (validPrice(ex.trailPrice)) act = ex.trailPrice
        else if (ex.trailPoints >= 0) act = ref + side * ex.trailPoints * tick
        if (long ? far >= act : far <= act) {
          ex.trailActive = true
          ex.trailExtreme = far
          ex.trailStop = far - side * off
        }
      } else if (long ? bar.L <= ex.trailStop : bar.H >= ex.trailStop) {
        trail = long ? Math.min(bar.O, ex.trailStop) : Math.max(bar.O, ex.trailStop)
      } else if (long ? far > ex.trailExtreme : far < ex.trailExtreme) {
        ex.trailExtreme = far
        ex.trailStop = far - side * off
      }
    }

    const reason = ex.comment || ex.id
    if (validPrice(stop) && (long ? bar.L <= stop : bar.H >= stop)) {
      return { price: this.slip(long ? Math.min(bar.O, stop) : Math.max(bar.O, stop), !long, tick), reason: ex.commentLoss || reason }
    }
    if (trail === trail) return { price: this.slip(trail, !long, tick), reason: ex.commentTrail || reason }
    if (validPrice(limit) && (long ? bar.H >= limit : bar.L <= limit)) {
      return { price: long ? Math.max(bar.O, limit) : Math.min(bar.O, limit), reason: ex.commentProfit || reason }
    }
    return null
  }

  /** Ends a bar outside the range traded on: what the script ordered on it is
   *  dropped. */
  idleBar(m: Machine, i: number) {
    this.cancelAll()
    const past = i >= m.env.tradeTo && i > 0
    this.equityCurve[i] = past ? this.equityCurve[i - 1] : this.cash
    this.posSizeHist[i] = past ? this.posSizeHist[i - 1] : 0
  }

  afterBar(m: Machine, i: number) {
    const bar: Bar = { T: m.T[i], O: m.O[i], H: m.H[i], L: m.L[i], C: m.C[i] }
    if (this.cfg.processOnClose && this.pending.length > 0) {
      const tick = m.tick()
      const orders = (this.pending = this.pending.slice())
      let kept = 0
      for (const ord of orders.slice()) {
        if (ord.kind === ordClose) this.execClose(ord.id, ord.comment, ord.qty, ord.qtyPct, i, bar.T, bar.C, tick)
        else if (ord.kind === ordCloseAll) this.execClose('', ord.comment, nan, nan, i, bar.T, bar.C, tick)
        else if (!validPrice(ord.limit) && !validPrice(ord.stop)) this.fillEntry(ord, bar.C, i, bar.T, tick)
        else orders[kept++] = ord
      }
      orders.length = kept
    }
    for (const lot of this.lots) {
      const seen = lot.entryBar === i && lot.rest !== null ? lot.rest : bar
      if (lot.entryBar === i && lot.rest === null && lot.entryPrice === bar.C && this.cfg.processOnClose) continue
      lot.best = this.posSide > 0 ? Math.max(lot.best, seen.H) : Math.min(lot.best, seen.L)
      lot.worst = this.posSide > 0 ? Math.min(lot.worst, seen.L) : Math.max(lot.worst, seen.H)
    }
    const eq = this.equity(bar.C)
    if (i > 0) {
      const prev = this.equityCurve[i - 1]
      if (prev > 0 && eq === eq) {
        const r = (eq - prev) / prev
        this.returnSum += r
        this.returnSquares += r * r
        if (r < 0) this.downSquares += r * r
        this.returnCount++
      }
    }
    this.equityCurve[i] = eq
    this.posSizeHist[i] = this.posSide * this.posQty
    if (eq > this.peakEquity) this.peakEquity = eq
    const dd = this.peakEquity - eq
    if (dd > this.maxDD) this.maxDD = dd
    if (this.peakEquity > 0) {
      const pct = (dd / this.peakEquity) * 100
      if (pct > this.maxDDPct) this.maxDDPct = pct
    }
  }

  finalize(m: Machine): StrategyResult {
    const { cfg } = this
    const lastBar = Math.min(m.n, m.env.tradeTo) - 1
    const equity = this.equity(lastBar >= 0 ? m.C[lastBar] : 0)
    const netProfit = equity - cfg.initialCapital
    const total = this.trades.length
    const wins = this.winningTrades
    const losses = this.losingTrades
    const perYear = barsPerYear(m, lastBar)
    return {
      initialCapital: cfg.initialCapital,
      equity,
      cash: this.cash,
      netProfit,
      netProfitPct: (netProfit / cfg.initialCapital) * 100,
      grossProfit: this.grossProfit,
      grossLoss: this.grossLoss,
      totalTrades: total,
      winningTrades: wins,
      losingTrades: losses,
      winRate: total > 0 ? (wins / total) * 100 : 0,
      profitFactor: this.grossProfit <= 0 ? 0 : this.grossLoss <= 0 ? Infinity : this.grossProfit / this.grossLoss,
      maxDrawdown: this.maxDD,
      maxDrawdownPct: this.maxDDPct,
      sharpe: sharpe(this.returnCount, this.returnSum, this.returnSquares, perYear),
      sortino: sortino(this.returnCount, this.returnSum, this.downSquares, perYear),
      avgTrade: total > 0 ? this.sumPnL / total : 0,
      avgWin: wins > 0 ? this.grossProfit / wins : 0,
      avgLoss: losses > 0 ? -this.grossLoss / losses : 0,
      posSide: this.posSide,
      posSize: this.posSide * this.posQty,
      posAvgPrice: this.posAvgPrice,
      posEntryBar: this.lots[0]?.entryBar ?? 0,
      posEntryId: this.lots[0]?.entryId ?? '',
      lastBar,
    }
  }
}

setNewStrategy((cfg) => new StrategyState(cfg))

/** The annualized Sharpe ratio of the bars' equity returns. */
function sharpe(count: number, sum: number, squares: number, perYear: number): number {
  if (count < 2) return 0
  const mean = sum / count
  const variance = (squares - count * mean * mean) / (count - 1)
  return variance <= 1e-24 ? 0 : (mean / Math.sqrt(variance)) * Math.sqrt(perYear)
}

/** As sharpe, but against the losing bars' returns alone. */
function sortino(count: number, sum: number, downSquares: number, perYear: number): number {
  if (count < 2) return 0
  const variance = downSquares / count
  return variance <= 1e-24 ? 0 : (sum / count / Math.sqrt(variance)) * Math.sqrt(perYear)
}

/** How many bars a year of this market has, counted over the bars traded on: a
 *  share has none at night, on weekends and on holidays. Under 30 days one
 *  weekend more or less would change the count too much, so there the market
 *  is taken to be always open. */
function barsPerYear(m: Machine, last: number): number {
  const day = 24 * 3600 * 1000
  const year = 365 * day
  // The first return is from the bar before to the first one traded on.
  const first = Math.max(m.env.tradeFrom - 1, 0)
  if (first < last) {
    const span = m.T[last] - m.T[first]
    if (span >= 30 * day) return year / (span / (last - first))
  }
  return m.env.intervalMs > 0 ? year / m.env.intervalMs : 252
}

// ---------------------------------------------------------------- strategy() and strategy.*

const declParams = [
  'title', 'shorttitle', 'overlay', 'format', 'precision', 'scale', 'pyramiding', 'calc_on_order_fills', 'calc_on_every_tick', 'max_bars_back',
  'backtest_fill_limits_assumption', 'default_qty_type', 'default_qty_value', 'initial_capital', 'currency', 'slippage', 'commission_type',
  'commission_value', 'process_orders_on_close', 'close_entries_rule', 'margin_long', 'margin_short', 'explicit_plot_zorder', 'max_lines_count',
  'max_labels_count', 'max_boxes_count', 'max_polylines_count', 'risk_free_rate', 'use_bar_magnifier', 'fill_orders_on_standard_ohlc',
]

builtinFuncs.strategy = {
  params: declParams,
  global: true,
  compile(c, a, x) {
    const get = (name: string) => a[declParams.indexOf(name)]
    declareScript(c, x, get)
    const num = (name: string, def: number) => fixedNum(get(name), def, `strategy's ${name}`)
    const text = (name: string, def: string) => fixedText(get(name), def, `strategy's ${name}`) || def
    const oneOf = (name: string, def: string, of: string[]) => {
      const v = text(name, def)
      if (!of.includes(v)) bad(get(name).tok, `strategy's ${name} must be one of ${of.join(', ')}`)
      return v
    }
    const capital = num('initial_capital', 10_000)
    const qtyType = oneOf('default_qty_type', 'percent_of_equity', ['percent_of_equity', 'fixed', 'cash'])
    const qty = num('default_qty_value', nan)
    const commission = num('commission_value', 0)
    const slippage = num('slippage', 0)
    const pyramiding = num('pyramiding', 0)
    c.s.isStrategy = true
    c.s.strategy = {
      initialCapital: capital > 0 ? capital : 10_000,
      qtyType,
      qtyValue: qty > 0 ? qty : qtyType === 'fixed' ? 1 : qtyType === 'cash' ? 1000 : 100,
      commissionType: oneOf('commission_type', 'percent', ['percent', 'cash_per_order', 'cash_per_contract']),
      commissionValue: commission >= 0 ? commission : 0,
      slippage: slippage >= 0 ? round(slippage) : 0,
      pyramiding: pyramiding >= 0 ? round(pyramiding) : 0,
      processOnClose: truth(num('process_orders_on_close', 0)),
      currency: text('currency', ''),
    }
    const ignored = (name: string, usual: (v: Cx) => boolean, why: string) => {
      const v = get(name)
      if (given(v) && !(v.konst && usual(v))) c.warn(v.tok ?? x.t, `strategy's ${name} is ignored: ${why}`)
    }
    const off = (v: Cx) => v.k === kFloat && !truth(v.kv)
    ignored('calc_on_order_fills', off, 'the script runs once a bar')
    ignored('close_entries_rule', (v) => v.ks === 'FIFO', 'strategy.close and strategy.exit close the entries they name')
    ignored('use_bar_magnifier', off, 'fills are worked out from the chart\'s own bars')
    ignored('backtest_fill_limits_assumption', off, 'a limit order fills when the price touches it')
    ignored('margin_long', (v) => v.kv === 100 || v.kv === 0, 'there are no margin calls')
    ignored('margin_short', (v) => v.kv === 100 || v.kv === 0, 'there are no margin calls')
    ignored('risk_free_rate', off, 'the Sharpe ratio is worked out against 0')
    return naRef
  },
}

function optText(a: Cx, fn: string, name: string): StrFn {
  if (!given(a) || isNaX(a)) return () => ''
  if (a.k !== kStr) bad(a.tok, `${fn}'s argument ${name} must be text`)
  return a.s
}

function optNum(a: Cx, fn: string, name: string): NumFn {
  if (!given(a)) return () => nan
  if (a.k !== kFloat) bad(a.tok, `${fn}'s argument ${name} must be a number`)
  return a.f
}

/** A function of orders: what its arguments are read by, and what it does. */
interface Args {
  text: (name: string) => StrFn
  num: (name: string) => NumFn
  flag: (name: string, def: boolean) => (m: Machine) => boolean
}

function orders(fn: string, params: string[], required: string[], build: (a: Args) => (st: StrategyState, m: Machine) => void): Bfn {
  return {
    params,
    compile(c, a, x) {
      const get = (name: string) => a[params.indexOf(name)]
      for (const name of required) if (!given(get(name))) bad(x.t, `${fn} is missing the argument ${name}`)
      if (!c.s.isStrategy) bad(x.t, `${fn} can only be used in a strategy: declare the script with strategy("name")`)
      for (const p of params) {
        if (p.startsWith('alert_') && given(get(p))) c.warn(get(p).tok ?? x.t, `${fn}'s argument ${p} is ignored: orders raise no alerts`)
      }
      if (fn === 'strategy.exit' && given(get('oca_name'))) {
        c.warn(get('oca_name').tok ?? x.t, "strategy.exit's argument oca_name is ignored: each exit is a group of its own")
      }
      const act = build({
        text: (name) => optText(get(name), fn, name),
        num: (name) => optNum(get(name), fn, name),
        flag(name, def) {
          const f = optNum(get(name), fn, name)
          return given(get(name)) ? (m) => truth(f(m)) : () => def
        },
      })
      const when = given(get('when')) ? optNum(get('when'), fn, 'when') : null
      return voidX((m) => {
        if (m.strat !== null && (when === null || truth(when(m)))) act(m.strat, m)
      })
    },
  }
}

const add = (fn: string, params: string[], required: string[], build: Parameters<typeof orders>[3]) => {
  builtinFuncs[fn] = orders(fn, params, required, build)
}

add(
  'strategy.entry',
  ['id', 'direction', 'qty', 'limit', 'stop', 'oca_name', 'oca_type', 'comment', 'alert_message', 'disable_alert', 'when'],
  ['id', 'direction'],
  (a) => {
    const id = a.text('id')
    const dir = a.num('direction')
    const qty = a.num('qty')
    const limit = a.num('limit')
    const stop = a.num('stop')
    const oca = a.text('oca_name')
    const ocaType = a.text('oca_type')
    const comment = a.text('comment')
    return (st, m) => {
      const side = Math.sign(dir(m))
      const type = ocaType(m)
      const group = type === 'cancel' || type === 'reduce' ? oca(m) : ''
      const ord = { kind: ordEntry, id: id(m), side, qty: qty(m), qtyPct: nan, limit: limit(m), stop: stop(m), oca: group, ocaType: type, comment: comment(m), placedBar: m.i }
      if (side === 1 || side === -1) st.queueEntry(m, ord)
    }
  },
)
add('strategy.close', ['id', 'comment', 'qty', 'qty_percent', 'alert_message', 'immediately', 'disable_alert', 'when'], ['id'], (a) => {
  const id = a.text('id')
  const comment = a.text('comment')
  const qty = a.num('qty')
  const pct = a.num('qty_percent')
  const now = a.flag('immediately', false)
  return (st, m) => st.queueClose(m, id(m), comment(m), qty(m), pct(m), now(m), false)
})
add('strategy.close_all', ['comment', 'alert_message', 'immediately', 'disable_alert', 'when'], [], (a) => {
  const comment = a.text('comment')
  const now = a.flag('immediately', false)
  return (st, m) => st.queueClose(m, '', comment(m), nan, nan, now(m), true)
})
add(
  'strategy.exit',
  [
    'id', 'from_entry', 'qty', 'qty_percent', 'profit', 'limit', 'loss', 'stop', 'trail_price', 'trail_points', 'trail_offset', 'oca_name', 'comment',
    'comment_profit', 'comment_loss', 'comment_trailing', 'alert_message', 'alert_profit', 'alert_loss', 'alert_trailing', 'disable_alert', 'when',
  ],
  ['id'],
  (a) => {
    const id = a.text('id')
    const from = a.text('from_entry')
    const [qty, pct, profit, limit, loss, stop, trailPrice, trailPoints, trailOffset] = [
      'qty', 'qty_percent', 'profit', 'limit', 'loss', 'stop', 'trail_price', 'trail_points', 'trail_offset',
    ].map(a.num)
    const [comment, commentProfit, commentLoss, commentTrail] = ['comment', 'comment_profit', 'comment_loss', 'comment_trailing'].map(a.text)
    return (st, m) =>
      st.registerExit(m, {
        id: id(m), fromEntry: from(m), qty: qty(m), qtyPct: pct(m), profit: profit(m), limit: limit(m), loss: loss(m), stop: stop(m),
        trailPrice: trailPrice(m), trailPoints: trailPoints(m), trailOffset: trailOffset(m), trailActive: false, trailExtreme: 0, trailStop: 0,
        comment: comment(m), commentProfit: commentProfit(m), commentLoss: commentLoss(m), commentTrail: commentTrail(m), placedBar: m.i,
      })
  },
)
add('strategy.cancel', ['id', 'when'], ['id'], (a) => {
  const id = a.text('id')
  return (st, m) => st.cancel(id(m))
})
add('strategy.cancel_all', ['when'], [], () => (st) => st.cancelAll())

builtinVars['strategy.long'] = () => konstX(1)
builtinVars['strategy.short'] = () => konstX(-1)
for (const [k, v] of Object.entries({
  'strategy.fixed': 'fixed',
  'strategy.percent_of_equity': 'percent_of_equity',
  'strategy.cash': 'cash',
  'strategy.commission.percent': 'percent',
  'strategy.commission.cash_per_order': 'cash_per_order',
  'strategy.commission.cash_per_contract': 'cash_per_contract',
  'strategy.oca.cancel': 'cancel',
  'strategy.oca.reduce': 'reduce',
  'strategy.oca.none': 'none',
  'strategy.direction.all': 'all',
  'strategy.direction.long': 'long',
  'strategy.direction.short': 'short',
})) {
  builtinVars[k] = () => strX(v)
}

/** A figure of the strategy's, def for a script that is none. */
function stratX(f: (st: StrategyState, m: Machine) => number, def: number): Cx {
  return numX((m) => (m.strat === null ? def : f(m.strat, m)))
}

const position = (st: StrategyState) => st.posSide * st.posQty

builtinVars['strategy.position_size'] = () => {
  const v = stratX(position, 0)
  v.hist = (m, k) => (m.strat === null ? 0 : k === 0 ? position(m.strat) : k > m.i ? nan : m.strat.posSizeHist[m.i - k])
  return v
}
builtinVars['strategy.equity'] = () => {
  const v = stratX((st, m) => st.equity(m.C[m.i]), 0)
  v.hist = (m, k) => (m.strat === null ? 0 : k === 0 ? m.strat.equity(m.C[m.i]) : k > m.i ? nan : m.strat.equityCurve[m.i - k])
  return v
}
builtinVars['strategy.position_avg_price'] = () => stratX((st) => (st.posSide === 0 ? nan : st.posAvgPrice), nan)
builtinVars['strategy.netprofit'] = () => stratX((st) => st.cash - st.cfg.initialCapital, 0)
builtinVars['strategy.openprofit'] = () => stratX((st, m) => st.openProfit(m.C[m.i]), 0)
builtinVars['strategy.grossprofit'] = () => stratX((st) => st.grossProfit, 0)
builtinVars['strategy.grossloss'] = () => stratX((st) => st.grossLoss, 0)
builtinVars['strategy.closedtrades'] = () => stratX((st) => st.trades.length, 0)
builtinVars['strategy.opentrades'] = () => stratX((st) => st.lots.length, 0)
builtinVars['strategy.wintrades'] = () => stratX((st) => st.winningTrades, 0)
builtinVars['strategy.losstrades'] = () => stratX((st) => st.losingTrades, 0)
builtinVars['strategy.initial_capital'] = () => stratX((st) => st.cfg.initialCapital, 0)
builtinVars['strategy.max_drawdown'] = () => stratX((st) => st.maxDrawdown, 0)

/** strategy.closedtrades.profit(0) and the like: a figure or a text of a trade,
 *  na for one there is not. */
function tradeFn<T>(list: (st: StrategyState) => T[], fig: ((t: T, st: StrategyState, m: Machine) => number) | null, str: ((t: T) => string) | null): Bfn {
  return {
    params: ['trade_num'],
    compile(c, a, x) {
      need(x, a, ['trade_num'], ['trade_num'])
      if (!c.s.isStrategy) bad(x.t, `${x.fn} can only be used in a strategy: declare the script with strategy("name")`)
      const at = a[0].f
      const pick = (m: Machine): T | undefined => (m.strat === null ? undefined : list(m.strat)[Math.trunc(at(m))])
      if (str) {
        return textX((m) => {
          const t = pick(m)
          return t === undefined ? '' : str(t)
        })
      }
      return numX((m) => {
        const t = pick(m)
        return t === undefined ? nan : fig!(t, m.strat!, m)
      })
    },
  }
}

const closed = (fig: (t: Trade) => number) => tradeFn((st) => st.trades, fig, null)
const open = (fig: (t: Lot, st: StrategyState, m: Machine) => number) => tradeFn((st) => st.lots, fig, null)
Object.assign(builtinFuncs, {
  'strategy.closedtrades.entry_price': closed((t) => t.entry),
  'strategy.closedtrades.exit_price': closed((t) => t.exit),
  'strategy.closedtrades.entry_bar_index': closed((t) => t.entryBar),
  'strategy.closedtrades.exit_bar_index': closed((t) => t.exitBar),
  'strategy.closedtrades.entry_time': closed((t) => t.entryTime),
  'strategy.closedtrades.exit_time': closed((t) => t.exitTime),
  'strategy.closedtrades.size': closed((t) => t.side * t.qty),
  'strategy.closedtrades.profit': closed((t) => t.pnl),
  'strategy.closedtrades.profit_percent': closed((t) => t.returnPct),
  'strategy.closedtrades.commission': closed((t) => t.fee),
  'strategy.closedtrades.entry_id': tradeFn((st) => st.trades, null, (t) => t.entryId),
  'strategy.closedtrades.exit_id': tradeFn((st) => st.trades, null, (t) => t.exitId),
  'strategy.opentrades.entry_price': open((t) => t.entryPrice),
  'strategy.opentrades.entry_bar_index': open((t) => t.entryBar),
  'strategy.opentrades.entry_time': open((t) => t.entryTime),
  'strategy.opentrades.size': open((t, st) => st.posSide * t.qty),
  'strategy.opentrades.profit': open((t, st, m) => (m.C[m.i] - t.entryPrice) * st.posSide * t.qty - t.entryFee),
  'strategy.opentrades.commission': open((t) => t.entryFee),
  'strategy.opentrades.entry_id': tradeFn((st) => st.lots, null, (t) => t.entryId),
})
