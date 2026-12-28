import { useSyncExternalStore } from 'react'

/** A value outside React that components can follow. Used by the chart
 *  workspace, where pointer moves and ticks would be too many for context. */
export interface TinyStore<T> {
  get: () => T
  set: (next: Partial<T> | ((prev: T) => Partial<T>)) => void
  subscribe: (fn: () => void) => () => void
}

export function createStore<T extends object>(initial: T): TinyStore<T> {
  let state = initial
  const subs = new Set<() => void>()
  return {
    get: () => state,
    set: (next) => {
      const patch = typeof next === 'function' ? next(state) : next
      let changed = false
      for (const k in patch) if (!Object.is(patch[k], state[k])) changed = true
      if (!changed) return
      state = { ...state, ...patch }
      for (const fn of [...subs]) fn()
    },
    subscribe: (fn) => {
      subs.add(fn)
      return () => {
        subs.delete(fn)
      }
    },
  }
}

/** The part of the store `pick` returns; pick must return the same object
 *  while nothing changed (a field, not a new array). */
export function useStore<T extends object, U>(store: TinyStore<T>, pick: (s: T) => U): U {
  return useSyncExternalStore(store.subscribe, () => pick(store.get()))
}
