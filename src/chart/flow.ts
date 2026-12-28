import { getJson } from '../lib/api'
import type { LiqMap } from './heat'
import type { FootprintBar } from './paint'

/** Order-flow data the bars don't carry: footprints and open interest. Asked
 *  for by indicators while they are on a chart, and refreshed as they go on
 *  asking; `ready` tells the chart to read again. */

interface Entry<T> {
  data: T | null
  at: number
  busy: boolean
}

const cache = new Map<string, Entry<unknown>>()

function read<T>(key: string, url: string, every: number, ready: () => void): T | null {
  let e = cache.get(key) as Entry<T> | undefined
  if (!e) {
    e = { data: null, at: 0, busy: false }
    cache.set(key, e)
    if (cache.size > 40) cache.delete(cache.keys().next().value as string)
  }
  if (!e.busy && Date.now() - e.at > every) {
    const held = e
    held.busy = true
    getJson<T>(url)
      .then((d) => {
        held.data = d
      })
      .catch(() => {}) // the last good data stays; asked again after `every`
      .finally(() => {
        held.busy = false
        held.at = Date.now()
        ready()
      })
  }
  return e.data
}

const q = encodeURIComponent

export interface Footprint {
  tick: number
  bars: FootprintBar[]
  partial: boolean
}

export const footprintOf = (id: string, interval: string, bars: number, ready: () => void) =>
  read<Footprint>(
    `fp|${id}|${interval}|${bars}`,
    `/api/market/footprint?id=${q(id)}&interval=${q(interval)}&bars=${bars}`,
    15_000, ready,
  )

export const openInterestOf = (id: string, interval: string, ready: () => void) =>
  read<{ points: [number, number, number][] }>(
    `oi|${id}|${interval}`,
    `/api/market/oi?id=${q(id)}&interval=${q(interval)}&limit=500`,
    60_000, ready,
  )

export const liqMapOf = (id: string, window: string, ready: () => void) =>
  read<LiqMap>(`lm|${id}|${window}`, `/api/market/liqmap?id=${q(id)}&window=${q(window)}`, 60_000, ready)
