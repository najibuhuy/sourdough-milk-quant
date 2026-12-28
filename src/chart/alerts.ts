import { getJson } from '../lib/api'
import { firedStore } from '../lib/fired'
import { createStore } from '../lib/tinyStore'
import { seriesOf } from './feed'
import { intervalMs } from './interval'
import { barIndex } from './transforms'
import type { AlertCondition, AlertLine, AlertSide, Bar, Drawing, MarketAlert } from './types'
import { drawingFns, drawingsOf, session, toast } from './workspace'

const API = import.meta.env.VITE_API_URL ?? ''

/** Alerts live in the backend, which checks them whether or not a page is
 *  open; this is the page's copy. */
export interface AlertsState {
  alerts: MarketAlert[]
  log: AlertLogItem[]
  loaded: boolean
  error: string | null
}

export interface AlertLogItem {
  id: number
  alert_id: number
  market: string
  message: string
  price: number
  ts: number
}

export const alertStore = createStore<AlertsState>({ alerts: [], log: [], loaded: false, error: null })

async function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error((data as { error?: string }).error ?? `${path}: ${res.status}`)
  return data as T
}

export async function loadAlerts() {
  try {
    const [a, l] = await Promise.all([
      getJson<{ alerts: MarketAlert[] }>('/api/alerts'),
      getJson<{ items: AlertLogItem[] }>('/api/alerts/log?limit=100'),
    ])
    alertStore.set({ alerts: a.alerts, log: l.items, loaded: true, error: null })
  } catch (e) {
    alertStore.set({ loaded: true, error: e instanceof Error ? e.message : String(e) })
  }
}

// one that fired may be over, and has a line in the log
firedStore.subscribe(() => {
  if (alertStore.get().loaded) void loadAlerts()
})

export interface AlertDraft {
  market?: string
  markets?: string[]
  interval: string
  conditions: AlertCondition[]
  once: boolean
  note: string
  drawing?: string | null
  expires_at: number | null
}

export async function createAlert(d: AlertDraft) {
  await send('POST', '/api/alerts', { ...d, active: true })
  await loadAlerts()
}

export async function updateAlert(id: number, p: Partial<MarketAlert>) {
  await send('PUT', `/api/alerts/${id}`, p)
  await loadAlerts()
}

export async function deleteAlert(id: number) {
  await send('DELETE', `/api/alerts/${id}`)
  await loadAlerts()
}

export const SIDES: { kind: AlertSide['kind']; label: string; period?: number }[] = [
  { kind: 'price', label: 'Price' },
  { kind: 'change_pct', label: 'Change %' },
  { kind: 'rsi', label: 'RSI', period: 14 },
  { kind: 'ema', label: 'EMA', period: 20 },
  { kind: 'sma', label: 'SMA', period: 20 },
  { kind: 'macd_hist', label: 'MACD histogram' },
  { kind: 'volume', label: 'Volume' },
  { kind: 'rvol', label: 'Relative volume', period: 20 },
]

export const OPS = [
  { op: 'cross', label: 'crosses' },
  { op: 'cross_up', label: 'crosses above' },
  { op: 'cross_down', label: 'crosses below' },
  { op: 'above', label: 'is above' },
  { op: 'below', label: 'is below' },
] as const

const sideText = (s: AlertSide) => {
  const d = SIDES.find((x) => x.kind === s.kind)
  return `${d?.label ?? s.kind}${s.period ? ` ${s.period}` : ''}`
}

export const conditionText = (c: AlertCondition) =>
  `${sideText(c.left)} ${OPS.find((o) => o.op === c.op)?.label ?? c.op} ${
    c.right ? (c.right.kind === 'line' ? 'the drawn line' : sideText(c.right)) : (c.value ?? '')
  }`

/** An alert that is one price level has a line on the chart. */
export const priceLevel = (a: MarketAlert): number | null =>
  a.conditions[0]?.left.kind === 'price' && a.conditions[0].value !== undefined ? a.conditions[0].value : null

// ---- alerts on a drawn line

/** Lines an alert can be on. An indicator's pane is each chart's own. */
export const alertable = (d: Drawing) => (d.kind === 'trend' || d.kind === 'ray') && !d.pane

/** The line as the server follows it: from the newest bar on, so much a bar.
 *  Null when it is vertical or has ended. */
export function lineOf(d: Drawing, bars: Bar[], interval: string, log: boolean): AlertLine | null {
  const last = bars[bars.length - 1]
  if (!last || d.points.length < 2) return null
  const [a, b] = d.points[0].t <= d.points[1].t ? d.points : [d.points[1], d.points[0]]
  const ms = intervalMs(interval)
  const ia = barIndex(bars, a.t, ms)
  const span = barIndex(bars, b.t, ms) - ia
  if (span === 0 || (log && (a.p <= 0 || b.p <= 0))) return null
  const goesOn = d.style.extendR || (d.kind === 'ray' && d.points[1].t > d.points[0].t)
  const startsAt = d.style.extendL || (d.kind === 'ray' && !goesOn) ? -Infinity : a.t
  if ((!goesOn && b.t < last.t) || startsAt > last.t) return null
  const step = log ? (b.p / a.p) ** (1 / span) : (b.p - a.p) / span
  const n = bars.length - 1 - ia
  return { kind: 'line', t: last.t, p: log ? a.p * step ** n : a.p + step * n, step, log, until: goesOn ? null : b.t }
}

/** Opens the alert on a line, or a new one. */
export function askLineAlert(market: string, d: Drawing, interval: string, log: boolean) {
  const old = alertStore.get().alerts.find((a) => a.market === market && a.drawing === d.id)
  if (old) session.set({ dialog: { k: 'alert', market, price: null, id: old.id } })
  else if (lineOf(d, seriesOf(market, interval).bars, interval, log)) {
    session.set({ dialog: { k: 'alert', market, price: null, drawing: d.id } })
  } else toast('That line does not reach the newest candle. Extend it to the right first', true)
}

/** An alert goes along when its line is moved, and away with it. */
async function followLines(market: string) {
  for (const a of alertStore.get().alerts) {
    if (a.market !== market || !a.drawing) continue
    const d = drawingsOf(market).find((x) => x.id === a.drawing)
    const old = a.conditions[0]?.right
    try {
      if (!d) {
        await deleteAlert(a.id)
        toast('The alert on that line was removed with it')
        continue
      }
      if (old?.kind !== 'line') continue
      const s = seriesOf(market, a.interval)
      if (s.bars.length === 0) await s.load()
      const line = lineOf(d, s.bars, a.interval, old.log)
      if (!line) {
        if (a.active) {
          await updateAlert(a.id, { active: false })
          toast('That line no longer reaches the newest candle: its alert is paused', true)
        }
        continue
      }
      const at = line.log ? old.p * old.step ** barsFrom(s.bars, old.t, a.interval) : old.p + old.step * barsFrom(s.bars, old.t, a.interval)
      // only its color or its width changed
      const same = (x: number, y: number) => Math.abs(x - y) <= Math.abs(y) * 1e-9 + 1e-12
      if (same(at, line.p) && same(old.step, line.step) && old.until === line.until) continue
      await updateAlert(a.id, { conditions: [{ ...a.conditions[0], right: line }, ...a.conditions.slice(1)] })
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), true)
    }
  }
}
const barsFrom = (bars: Bar[], t: number, interval: string) =>
  bars.length - 1 - barIndex(bars, t, intervalMs(interval))

const waits = new Map<string, ReturnType<typeof setTimeout>>()
drawingFns.add((market) => {
  if (!alertStore.get().alerts.some((a) => a.market === market && a.drawing)) return
  clearTimeout(waits.get(market))
  waits.set(market, setTimeout(() => void followLines(market), 600))
})
