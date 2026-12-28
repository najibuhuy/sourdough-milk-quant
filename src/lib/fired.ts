import type { Envelope } from './types'
import { savedPrefs } from './prefs'
import { createStore } from './tinyStore'

/** Alerts that fired while a page is open: shown over whichever page it is,
 *  and by the browser when the user allowed that. */
export interface Fired {
  id: number
  market: string
  message: string
  price: number
}

export const firedStore = createStore<{ list: Fired[]; count: number }>({ list: [], count: 0 })

const seen = new Set<number>()

export function onAlertEnvelope(env: Envelope) {
  const id = Number(env.data['log_id'] ?? env.ts)
  // a new connection is sent the last of each kind again
  if (seen.has(id) || Date.now() - env.ts > 60_000) return
  seen.add(id)
  show({ id, market: env.symbol, message: String(env.data['message'] ?? 'Alert'), price: Number(env.data['price']) })
}

function show(f: Fired) {
  firedStore.set((s) => ({ list: [...s.list, f].slice(-5), count: s.count + 1 }))
  if (savedPrefs().notify && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    new Notification(f.market, { body: f.message, tag: `alert-${f.id}` })
  }
}

// the page's own count down from zero, the server's up
let own = 0
/** An alert the page itself found. */
export const tell = (f: Omit<Fired, 'id'>) => show({ ...f, id: --own })

export const dismissFired = (id: number) => firedStore.set((s) => ({ list: s.list.filter((f) => f.id !== id) }))
