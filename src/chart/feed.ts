import type { Bar, MarketHit, MarketInfo, MarketQuote } from './types'
import { getJson, wsUrl } from '../lib/api'
import { hoursOf, type Hours, type Part } from './sessions'

/** Market data for the chart workspace: REST pages of history joined to one
 *  shared `/ws/market` socket. Charts of the same market and interval share
 *  one series. */

type Wire = [number, number, number, number, number, number]
const toBar = (b: Wire): Bar => ({ t: b[0], o: b[1], h: b[2], l: b[3], c: b[4], v: b[5] ?? 0 })

const q = encodeURIComponent

// ------------------------------------------------------------------ REST

interface BarsPage {
  source: string
  delay_secs: number
  bars: Wire[]
  more: boolean
}

export async function fetchBars(id: string, interval: string, end?: number, limit = 1000, hours: Hours = '') {
  const page = await getJson<BarsPage>(
    `/api/market/bars?id=${q(id)}&interval=${q(interval)}&limit=${limit}${end ? `&end=${Math.floor(end)}` : ''}${hours ? `&session=${hours}` : ''}`,
  )
  return { ...page, bars: page.bars.map(toBar) }
}

export const searchMarkets = (text: string, ex = '', limit = 40) =>
  getJson<{ results: MarketHit[] }>(
    `/api/market/search?q=${q(text)}&limit=${limit}${ex ? `&ex=${q(ex)}` : ''}`,
  ).then((r) => r.results)

const infos = new Map<string, Promise<MarketInfo>>()

export function marketInfo(id: string): Promise<MarketInfo> {
  let p = infos.get(id)
  if (!p) {
    p = getJson<MarketInfo>(`/api/market/info?id=${q(id)}`)
    infos.set(id, p)
    p.catch(() => infos.delete(id)) // a failure is asked again next time
  }
  return p
}

export const fetchQuotes = (ids: string[]) =>
  getJson<{ quotes: MarketQuote[] }>(`/api/market/quotes?ids=${ids.map(q).join(',')}`).then(
    (r) => r.quotes,
  )

/** A US stock's newest trade outside the regular hours, if any since. */
export interface Extended {
  id: string
  session: Part | null
  price: number | null
  change: number | null
  change_pct: number | null
  ts: number | null
}

export const fetchExtended = (id: string) => getJson<Extended>(`/api/market/extended?id=${q(id)}`)

export interface MarketNews {
  title: string
  publisher: string
  link: string
  ts: number
}

/** Its links go into the page, so only those of the web are let in. */
export const fetchNews = (id: string) =>
  getJson<{ items: MarketNews[] }>(`/api/market/news?id=${q(id)}`).then((r) => r.items.filter((n) => /^https?:\/\//i.test(n.link)))

/** Used until the backend has answered, so that a chart can draw at once. */
export function guessInfo(id: string): MarketInfo {
  const [exchange, code = ''] = id.split(':')
  return {
    id, code, exchange, name: code, type: '', currency: '', tick: 0.01, decimals: 2,
    timezone: 'UTC', session: '24x7', delay_secs: 0, live: false, depth: false, perp: false,
  }
}

// ---------------------------------------------------------------- socket

type Msg = Record<string, unknown> & { ch: string; id?: string; interval?: string; session?: string }
const keyOf = (m: Msg) => `${m.ch}|${m.id ?? ''}|${m.interval ?? ''}${m.session ? `|${m.session}` : ''}`
type Sub = { req: Record<string, unknown>; fns: Set<(m: Msg) => void> }

class Socket {
  private ws: WebSocket | null = null
  private subs = new Map<string, Sub>()
  private backoff = 1000
  private timer: ReturnType<typeof setTimeout> | null = null
  private quoteFns = new Map<object, { ids: string[]; fn: (q: MarketQuote[]) => void }>()
  private openedOnce = false
  up = false
  /** why the server would not or could not serve a request, by its key */
  errors = new Map<string, string>()
  statusFns = new Set<() => void>()
  /** called when the socket is back after a drop: what came meanwhile is missing */
  backFns = new Set<() => void>()

  private url() {
    return `${wsUrl().replace(/\/$/, '')}/market`
  }

  private open() {
    if (this.ws || this.timer) return
    const ws = new WebSocket(this.url())
    this.ws = ws
    ws.onopen = () => {
      this.backoff = 1000
      this.setUp(true)
      for (const s of this.subs.values()) this.send({ op: 'sub', ...s.req })
      if (this.quoteFns.size) this.sendQuotes()
      if (this.openedOnce) for (const fn of [...this.backFns]) fn()
      this.openedOnce = true
    }
    ws.onmessage = (e) => {
      let m: Msg
      try {
        m = JSON.parse(e.data as string)
      } catch {
        return
      }
      if (m.ch === 'quotes') {
        const quotes = m.quotes as MarketQuote[]
        for (const w of [...this.quoteFns.values()]) w.fn(quotes)
        return
      }
      if (m.ch === 'error') {
        const f = m.for as Msg | undefined
        if (f?.ch) this.errors.set(keyOf(f), String(m.error))
        return
      }
      const key = keyOf(m)
      this.errors.delete(key)
      const sub = this.subs.get(key)
      if (sub) for (const fn of [...sub.fns]) fn(m)
    }
    ws.onclose = () => {
      this.ws = null
      this.setUp(false)
      if (this.subs.size === 0 && this.quoteFns.size === 0) return
      this.timer = setTimeout(() => {
        this.timer = null
        this.open()
      }, this.backoff)
      this.backoff = Math.min(this.backoff * 2, 15_000)
    }
    ws.onerror = () => ws.close()
  }

  private setUp(up: boolean) {
    this.up = up
    for (const fn of [...this.statusFns]) fn()
  }

  private send(m: object) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m))
  }

  sub(ch: string, id: string, interval: string, fn: (m: Msg) => void, hours: Hours = ''): () => void {
    const req: Msg = { ch, id, ...(interval && { interval }), ...(hours && { session: hours }) }
    const key = keyOf(req)
    let s = this.subs.get(key)
    if (!s) {
      s = { req, fns: new Set() }
      this.subs.set(key, s)
      this.send({ op: 'sub', ...s.req })
    }
    s.fns.add(fn)
    this.open()
    const held = s
    return () => {
      held.fns.delete(fn)
      if (held.fns.size === 0 && this.subs.get(key) === held) {
        this.subs.delete(key)
        this.send({ op: 'unsub', ...held.req })
      }
    }
  }

  /** The server keeps one quote list a connection, so everyone's is joined. */
  private sendQuotes() {
    const ids = [...new Set([...this.quoteFns.values()].flatMap((w) => w.ids))].slice(0, 200)
    this.send({ op: 'sub', ch: 'quotes', ids })
  }

  quotes(ids: string[], fn: (q: MarketQuote[]) => void): () => void {
    const key = {}
    this.quoteFns.set(key, { ids, fn })
    this.open()
    this.sendQuotes()
    return () => {
      this.quoteFns.delete(key)
      this.sendQuotes()
    }
  }
}

export const socket = new Socket()

export const watchDepth = (
  id: string,
  fn: (d: { ts: number; bids: [number, number][]; asks: [number, number][] }) => void,
) => socket.sub('depth', id, '', (m) => fn(m as never))

export const watchTrades = (
  id: string,
  fn: (trades: [number, number, number, 1 | -1][]) => void,
) => socket.sub('trades', id, '', (m) => fn(m.trades as never))

// ---------------------------------------------------------------- series

/** What a chart's history can grow to; more would slow every redraw. */
const MAX_BARS = 60_000

export class Series {
  readonly id: string
  readonly interval: string
  readonly hours: Hours
  /** oldest first; replaced on a new page, its last item replaced on a tick */
  bars: Bar[] = []
  more = true
  loading = false
  error: string | null = null
  source = ''
  delay = 0
  /** goes up whenever anything changed */
  rev = 0
  private fns = new Set<() => void>()
  private stop: (() => void) | null = null
  private stopBack: (() => void) | null = null
  private refs = 0
  private retry: ReturnType<typeof setTimeout> | null = null
  private retries = 0

  constructor(id: string, interval: string, hours: Hours = '') {
    this.id = id
    this.interval = interval
    this.hours = hours
  }

  private changed() {
    this.rev++
    for (const fn of [...this.fns]) fn()
  }

  subscribe = (fn: () => void) => {
    this.fns.add(fn)
    return () => {
      this.fns.delete(fn)
    }
  }

  hold() {
    this.refs++
    if (this.refs === 1) {
      if (this.bars.length === 0) void this.load()
      else void this.catchUp()
      this.stop = socket.sub('bars', this.id, this.interval, (m) => this.tick(m), this.hours)
      this.stopBack = () => socket.backFns.delete(this.catchUp)
      socket.backFns.add(this.catchUp)
    }
  }

  release() {
    this.refs--
    if (this.refs > 0) return
    this.stop?.()
    this.stopBack?.()
    if (this.retry) clearTimeout(this.retry)
    this.retry = null
  }

  private tick(m: Msg) {
    if (!Array.isArray(m.bar) || this.bars.length === 0) return
    const b = toBar(m.bar as Wire)
    const last = this.bars[this.bars.length - 1]
    if (b.t < last.t) return
    if (b.t === last.t) this.bars[this.bars.length - 1] = b
    else this.bars.push(b)
    this.changed()
  }

  /** What was missed while the socket was down or nobody watched. */
  private catchUp = async () => {
    if (this.bars.length === 0 || this.loading) return
    try {
      const page = await fetchBars(this.id, this.interval, undefined, 500, this.hours)
      if (page.bars.length === 0) return
      const from = page.bars[0].t
      const cut = this.bars.findIndex((b) => b.t >= from)
      if (cut < 0) {
        // away for longer than a page: start again rather than leave a hole
        this.bars = page.bars
        this.more = page.more
      } else {
        this.bars = this.bars.slice(0, cut).concat(page.bars)
      }
      this.changed()
    } catch {
      /* the next reconnect tries again */
    }
  }

  async load(): Promise<void> {
    if (this.loading) return
    this.loading = true
    this.error = null
    this.changed()
    try {
      const page = await fetchBars(this.id, this.interval, undefined, 1000, this.hours)
      this.bars = page.bars
      this.more = page.more && page.bars.length > 0
      this.source = page.source
      this.delay = page.delay_secs
      this.retries = 0
      if (page.bars.length === 0) this.error = 'No candles for this market and interval'
    } catch (e) {
      this.error = e instanceof Error ? e.message : String(e)
      if (this.refs > 0 && this.retries < 6) {
        this.retry = setTimeout(() => void this.load(), 3000 * 2 ** this.retries)
        this.retries++
      }
    }
    this.loading = false
    this.changed()
  }

  /** The page before the oldest bar. False when there is none or it failed. */
  async loadMore(): Promise<boolean> {
    if (this.loading || !this.more || this.bars.length === 0 || this.bars.length >= MAX_BARS) return false
    this.loading = true
    this.changed()
    let added = false
    try {
      const first = this.bars[0].t
      const page = await fetchBars(this.id, this.interval, first, 2000, this.hours)
      const older = page.bars.filter((b) => b.t < first)
      this.more = page.more && older.length > 0
      if (older.length > 0) {
        this.bars = older.concat(this.bars)
        added = true
      }
    } catch {
      // keep `more`, wait a little so a failing source is not hammered
      await new Promise((r) => setTimeout(r, 3000))
    }
    this.loading = false
    this.changed()
    return added
  }

  /** Load back until `t` is covered, or the history or the limit ends. */
  async loadTo(t: number): Promise<void> {
    while (this.bars.length > 0 && this.bars[0].t > t) {
      if (this.loading) await new Promise((r) => setTimeout(r, 100))
      else if (!(await this.loadMore())) break
    }
  }
}

const all = new Map<string, Series>()

/** The candles of a market, in the hours the settings choose for it. */
export function seriesOf(id: string, interval: string): Series {
  const hours = hoursOf(id, interval)
  const key = `${id}|${interval}|${hours}`
  let s = all.get(key)
  if (!s) {
    s = new Series(id, interval, hours)
    all.set(key, s)
    if (all.size > 60) {
      // forget the oldest nobody is looking at
      for (const [k, v] of all) {
        if (v !== s && v['refs'] <= 0) {
          all.delete(k)
          break
        }
      }
    }
  }
  return s
}
