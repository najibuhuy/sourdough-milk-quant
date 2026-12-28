import { tell } from '../lib/fired'
import type { Computed } from './engine'
import type { Recorder } from './live'
import { microText } from './liveplots'
import type { Bar } from './types'
import { fmtShort } from './util'

/** Alerts only the page can check: a Pine script's own conditions and
 *  `alert()` calls, and what is found in the recorded order flow. They are
 *  looked at while a chart with the indicator is open, whether or not its tab
 *  is in front. */

/** `IndicatorConf.alerts` holds the titles of a script's conditions, and this
 *  for its `alert()` calls. */
export const ALERT_CALLS = '()'

/** By indicator, market and interval: what has fired or was so when first
 *  looked at, which is no news. */
const known = new Map<string, Set<string>>()

export function checkScripts(market: string, interval: string, computed: Computed[], bars: Bar[]) {
  const n = bars.length
  if (n === 0) return
  for (const { conf, def, res } of computed) {
    if (!conf.alerts?.length || !def?.script || !res || res.needs.length > 0) continue
    const now: { key: string; text: string }[] = []
    def.script.alerts.forEach((a, k) => {
      if (!conf.alerts?.includes(a.title)) return
      // the candle before too: it may have come true as it closed
      for (const bar of res.alertBars[k] ?? []) {
        if (bar >= n - 2 && bar < n) now.push({ key: `${a.title}@${bars[bar].t}`, text: a.message || a.title })
      }
    })
    if (conf.alerts.includes(ALERT_CALLS)) {
      for (const c of res.alertCalls) {
        if (c.bar < n - 2 || c.bar >= n || (c.closeOnly && c.bar === n - 1)) continue
        now.push({ key: `()${c.message}@${bars[c.bar].t}`, text: c.message })
      }
    }
    const id = `${conf.uid}|${market}|${interval}|${[...conf.alerts].sort().join('|')}`
    const old = known.get(id)
    if (!old) {
      known.set(id, new Set(now.map((x) => x.key)))
      if (known.size > 300) known.delete(known.keys().next().value as string)
      continue
    }
    for (const { key, text } of now) {
      if (old.has(key)) continue
      old.add(key)
      tell({ market, message: `${def.short} ${interval}: ${text}`, price: bars[n - 1].c })
    }
  }
}

/** How much of a recording each indicator has been told of. */
const read = new Map<string, number>()

export function checkFlow(market: string, computed: Computed[], rec: Recorder) {
  for (const { conf, def } of computed) {
    const kind = def?.special
    const from = Number(conf.inputs.tell ?? 0)
    if ((kind !== 'micro' && kind !== 'liq') || !(from > 0 || conf.inputs.tell === true)) continue
    const id = `${conf.uid}|${market}|${kind}`
    const at = (kind === 'micro' ? rec.events.at(-1)?.end : rec.liqs.at(-1)?.[0]) ?? 0
    const seen = read.get(id)
    read.set(id, at)
    if (seen === undefined) continue
    if (kind === 'micro') {
      for (const e of rec.events.filter((x) => x.end > seen)) tell({ market, message: microText(e), price: e.price })
    } else {
      for (const [t, price, qty, side] of rec.liqs) {
        if (t > seen && price * qty >= from) {
          tell({ market, message: `${side > 0 ? 'Long' : 'Short'} liquidated: ${fmtShort(price * qty)}`, price })
        }
      }
    }
  }
}
