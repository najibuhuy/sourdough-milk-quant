import { useEffect, useReducer, useState } from 'react'
import type { SecurityNeed } from '../pine/types'
import type { ChartEngine } from './engine'
import { fetchExtended, guessInfo, marketInfo, seriesOf, type Extended, type Series } from './feed'
import { closedBy } from './replay'
import { hasHours } from './sessions'
import type { Bar, MarketInfo } from './types'
import { workspace } from './workspace'

/** The engines on screen, by their chart's place in the layout: for what
 *  works on "the chart" from outside it (toolbar, tester, panels, sync). */
export const engines = new Map<number, ChartEngine>()

export const activeEngine = () => engines.get(workspace.get().layout.active)

const paintFns = new Set<(cell: number) => void>()
export const tellPainted = (cell: number) => {
  for (const fn of [...paintFns]) fn(cell)
}

/** The engine of a chart, with a new render when it painted; at most one
 *  every `ms`, as charts paint with every move of the pointer. */
export function useEngine(cell: number, ms = 300): ChartEngine | undefined {
  const [, again] = useReducer((x: number) => x + 1, 0)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const fn = (i: number) => {
      if (i !== cell || timer) return
      timer = setTimeout(() => {
        timer = null
        again()
      }, ms)
    }
    paintFns.add(fn)
    again()
    return () => {
      paintFns.delete(fn)
      if (timer) clearTimeout(timer)
    }
  }, [cell, ms])
  return engines.get(cell)
}

export function useInfo(id: string): MarketInfo {
  const [info, setInfo] = useState(() => guessInfo(id))
  useEffect(() => {
    let on = true
    setInfo((i) => (i.id === id ? i : guessInfo(id)))
    marketInfo(id)
      .then((i) => on && setInfo(i))
      .catch(() => {}) // the chart itself says what is wrong with the market
    return () => {
      on = false
    }
  }, [id])
  return info.id === id || info.id.toUpperCase() === id.toUpperCase() ? info : guessInfo(id)
}

/** A US stock's pre-market or after-hours price, asked once a minute. */
export function useExtended(info: MarketInfo, on = true): Extended | null {
  const [ext, setExt] = useState<Extended | null>(null)
  const { id } = info
  // until its details are here a market has no type, and may be an index
  const ask = on && info.type !== '' && id.startsWith('US:') && hasHours(id, info.type)
  useEffect(() => {
    if (!ask) return setExt(null)
    let live = true
    const get = () => void fetchExtended(id).then((x) => live && setExt(x.session ? x : null)).catch(() => {}) // the last one stays
    get()
    const timer = setInterval(get, 60_000)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [id, ask])
  return ext?.id === id ? ext : null
}

/** The other series a chart's Pine scripts ask for with request.security. */
export class Desk {
  private held = new Map<string, { s: Series; stop: () => void; cut: Bar[] | null; n: number; rev: number }>()
  private ready: () => void

  constructor(ready: () => void) {
    this.ready = ready
  }

  get(own: string, need: SecurityNeed, clock: number | null): Bar[] | null {
    const id = need.symbol || own
    const key = `${id}|${need.interval}`
    const s = seriesOf(id, need.interval)
    let h = this.held.get(key)
    if (h && h.s !== s) {
      // the settings now show other hours
      h.stop()
      h.s.release()
      h = undefined
    }
    if (!h) {
      h = { s, stop: s.subscribe(this.ready), cut: null, n: -1, rev: -1 }
      this.held.set(key, h)
      s.hold()
    }
    // a series that cannot load reads as empty, so the script gets na and
    // goes on instead of waiting for ever
    if (h.s.bars.length === 0) return h.s.error ? [] : null
    if (clock === null) return h.s.bars
    const n = closedBy(h.s.bars, clock, need.interval)
    if (!h.cut || h.n !== n || h.rev !== h.s.rev) {
      h.cut = h.s.bars.slice(0, n)
      h.n = n
      h.rev = h.s.rev
    }
    return h.cut
  }

  release() {
    for (const h of this.held.values()) {
      h.stop()
      h.s.release()
    }
    this.held.clear()
  }
}
