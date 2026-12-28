import { socket } from './feed'
import { Absorption, Icebergs, type MicroEvent, type Top, type Trade } from './micro'

/** Order flow no server keeps a history of: recorded here from when an
 *  indicator first asks for it, and shared by the charts of a market. */

export type Channel = 'trades' | 'depth' | 'book' | 'liqs'

/** What was traded in a second, in quote money. */
export interface Second {
  t: number
  net: number
  vol: number
}

/** A minute's largest trade of a side, and how many average trades it was. */
export interface Big {
  t: number
  price: number
  qty: number
  ratio: number
  side: 1 | -1
}

/** A second of the book: what rests in each row (`k * step` high). */
export interface BookCol {
  t: number
  rows: Int32Array
  qty: Float32Array
}

export type Liq = [ts: number, price: number, qty: number, side: 1 | -1]

const KEEP_SECS = 6 * 3600
const KEEP_COLS = 7200
const KEEP_LIQS = 20_000
const KEEP_EVENTS = 2000
/** trades before an average means something */
const WARMUP = 50
/** Data outlives its last reader this long: a change of layout is no gap. */
const LINGER = 30_000

/** 1, 2 or 5 times a power of ten, at least `v`. */
export function niceStep(v: number): number {
  const mag = 10 ** Math.floor(Math.log10(v))
  return Number(([1, 2, 5, 10].map((k) => k * mag).find((s) => s >= v * 0.999) ?? v).toPrecision(6))
}

export class Recorder {
  readonly id: string
  secs: Second[] = []
  bigs: Big[] = []
  obi: [t: number, v: number][] = []
  cols: BookCol[] = []
  step = 0
  events: MicroEvent[] = []
  liqs: Liq[] = []
  rev = 0
  /** when each channel's recording began, by the exchange's clock */
  since: Partial<Record<Channel, number>> = {}
  private held = new Map<Channel, { n: number; stop: () => void; end?: ReturnType<typeof setTimeout> }>()
  private fns = new Set<() => void>()
  private timer: ReturnType<typeof setTimeout> | null = null
  private last = 0
  private n = 0
  private q = 0
  private row = 0
  private top: Top | null = null
  private absorption = new Absorption()
  private icebergs = new Icebergs()

  constructor(id: string) {
    this.id = id
  }

  subscribe(fn: () => void) {
    this.fns.add(fn)
    return () => {
      this.fns.delete(fn)
    }
  }

  /** Records a channel until every one who asked has let go. */
  use(ch: Channel): () => void {
    let h = this.held.get(ch)
    if (!h) {
      h = { n: 0, stop: socket.sub(ch, this.id, '', (m) => this.on(ch, m)) }
      this.held.set(ch, h)
    }
    clearTimeout(h.end)
    h.n++
    const mine = h
    let done = false
    return () => {
      if (done) return
      done = true
      if (--mine.n > 0) return
      mine.end = setTimeout(() => {
        mine.stop()
        this.held.delete(ch)
        this.forget(ch)
      }, LINGER)
    }
  }

  /** Why a channel has nothing, as the server put it. */
  trouble(ch: Channel): string | null {
    return socket.errors.get(`${ch}|${this.id}|`) ?? null
  }

  private forget(ch: Channel) {
    delete this.since[ch]
    if (ch === 'trades') {
      this.secs = []
      this.bigs = []
      this.events = []
      this.n = this.q = this.last = this.row = 0
      this.absorption = new Absorption()
      this.icebergs = new Icebergs()
    } else if (ch === 'depth') this.top = null
    else if (ch === 'book') {
      this.obi = []
      this.cols = []
    } else this.liqs = []
  }

  private changed() {
    this.rev++
    this.timer ??= setTimeout(() => {
      this.timer = null
      for (const fn of [...this.fns]) fn()
    }, 1000)
  }

  on(ch: Channel, m: Record<string, unknown>) {
    if (ch === 'trades') this.onTrades(m.trades as Trade[])
    else if (ch === 'depth') {
      this.since.depth ??= Number(m.ts)
      this.top = m as unknown as Top
      this.icebergs.onBook(this.top)
      if (this.n >= WARMUP) this.found(this.icebergs.settle(this.last, this.q / this.n))
    } else if (ch === 'book') this.onBook(m as never)
    else this.onLiqs(m.liqs as Liq[])
  }

  private onTrades(list: Trade[]) {
    if (list.length === 0) return
    const newest = list[list.length - 1][0]
    if (this.since.trades === undefined) {
      // the first message may bring trades from before
      this.since.trades = this.last = newest
      return
    }
    // after a reconnect some come again
    const old = list[0][0] < this.last - 2000
    for (const t of list) {
      const [ts, price, qty, side] = t
      if ((old && ts <= this.last) || !(price > 0) || !(qty > 0)) continue
      this.second(ts, price * qty, side)
      this.n++
      this.q += qty
      if (this.n >= WARMUP) this.big(ts, price, qty, side)
      this.row ||= niceStep(price * 1e-4)
      this.found(this.absorption.onTrade(t, this.row))
      if (this.top) this.icebergs.onTrade(t, this.top)
      this.last = Math.max(this.last, ts)
    }
    this.changed()
  }

  private second(ts: number, worth: number, side: 1 | -1) {
    const t = ts - (ts % 1000)
    let i = this.secs.length - 1
    while (i >= 0 && this.secs[i].t > t && i > this.secs.length - 30) i--
    if (i >= 0 && this.secs[i].t === t) {
      this.secs[i].net += side * worth
      this.secs[i].vol += worth
      return
    }
    if (i >= 0 && this.secs[i].t > t) return // too late to have a place
    this.secs.splice(i + 1, 0, { t, net: side * worth, vol: worth })
    if (this.secs.length > KEEP_SECS) this.secs.splice(0, 600)
  }

  private big(ts: number, price: number, qty: number, side: 1 | -1) {
    const ratio = (qty * this.n) / this.q
    if (ratio < 1) return
    const minute = Math.floor(ts / 60_000)
    for (let i = this.bigs.length - 1; i >= 0 && Math.floor(this.bigs[i].t / 60_000) >= minute; i--) {
      const b = this.bigs[i]
      if (b.side !== side || Math.floor(b.t / 60_000) !== minute) continue
      if (qty > b.qty) this.bigs[i] = { t: ts, price, qty, ratio, side }
      return
    }
    this.bigs.push({ t: ts, price, qty, ratio, side })
    if (this.bigs.length > 1440) this.bigs.shift()
  }

  private found(list: MicroEvent[]) {
    if (list.length === 0) return
    this.events = [...this.events, ...list].slice(-KEEP_EVENTS)
    this.changed()
  }

  private onBook(m: { ts: number; step: number; rows: [number, number][]; obi: number }) {
    this.since.book ??= m.ts
    const before = this.obi[this.obi.length - 1]
    if (before && m.ts <= before[0]) return
    // smoothed over ten seconds or so: a book's top flickers
    this.obi.push([m.ts, before ? before[1] + (m.obi - before[1]) * (2 / 11) : m.obi])
    if (this.obi.length > KEEP_SECS) this.obi.splice(0, 600)
    if (this.step && this.step !== m.step) this.cols = this.cols.map((c) => rebin(c, this.step / m.step))
    this.step = m.step
    this.cols.push({ t: m.ts, rows: Int32Array.from(m.rows, (r) => r[0]), qty: Float32Array.from(m.rows, (r) => r[1]) })
    if (this.cols.length > KEEP_COLS) this.cols.splice(0, 120)
    this.changed()
  }

  private onLiqs(list: Liq[]) {
    this.since.liqs ??= Date.now()
    for (const l of list) {
      const again = this.liqs.slice(-200).some((x) => x[0] === l[0] && x[1] === l[1] && x[2] === l[2] && x[3] === l[3])
      if (!again) this.liqs.push(l)
    }
    if (this.liqs.length > KEEP_LIQS) this.liqs.splice(0, this.liqs.length - KEEP_LIQS)
    this.changed()
  }
}

/** A column in rows of another height. */
function rebin(c: BookCol, k: number): BookCol {
  const by = new Map<number, number>()
  c.rows.forEach((r, i) => {
    const to = Math.round(r * k)
    by.set(to, (by.get(to) ?? 0) + c.qty[i])
  })
  const rows = [...by].sort((a, b) => a[0] - b[0])
  return { t: c.t, rows: Int32Array.from(rows, (r) => r[0]), qty: Float32Array.from(rows, (r) => r[1]) }
}

const all = new Map<string, Recorder>()

export function recorderOf(id: string): Recorder {
  let r = all.get(id)
  if (!r) all.set(id, (r = new Recorder(id)))
  return r
}

/** The perpetual of a spot pair, and the other way round. */
export function pairOf(id: string): string | null {
  if (!/^(BINANCE|BYBIT|OKX|GATE|MEXC|BITGET):/.test(id)) return null
  return id.endsWith('.P') ? id.slice(0, -2) : `${id}.P`
}
