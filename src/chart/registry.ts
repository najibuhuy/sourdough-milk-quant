import { BUILTIN_SCRIPTS, compile, createRunner } from '../pine/index'
import type { InputValue, PineError, Runner, Script } from '../pine/types'
import { NATIVE, nativeRunner, type Special } from './native'
import type { IndicatorConf } from './types'
import { uid } from './util'

/** Every indicator there is, native, shipped Pine or the user's own Pine,
 *  behind one shape. */
export interface IndicatorDef {
  kind: string
  short: string
  name: string
  category: string
  aliases: string
  script: Script | null
  special?: Special
  source?: string
  /** why a script cannot run */
  errors?: PineError[]
}

export const CATEGORIES: { key: string; label: string }[] = [
  { key: 'mine', label: 'My scripts' },
  { key: 'strategy', label: 'Strategies' },
  { key: 'pattern', label: 'Patterns' },
  { key: 'average', label: 'Moving averages' },
  { key: 'channel', label: 'Channels' },
  { key: 'trend', label: 'Trend' },
  { key: 'oscillator', label: 'Oscillators' },
  { key: 'volatility', label: 'Volatility' },
  { key: 'volume', label: 'Volume' },
  { key: 'orderflow', label: 'Order flow' },
]

export interface UserScript {
  id: string
  name: string
  source: string
  updated: number
}

const defs = new Map<string, IndicatorDef>()
for (const n of NATIVE) {
  defs.set(n.key, {
    kind: n.key, short: n.short, name: n.name, category: n.category, aliases: n.aliases,
    script: n.script, special: n.special,
  })
}

function fromPine(kind: string, category: string, aliases: string, source: string, name = ''): IndicatorDef {
  const r = compile(source)
  if (!r.ok) {
    return { kind, short: name || kind, name: name || kind, category, aliases, script: null, source, errors: r.errors }
  }
  return {
    kind, short: r.script.shortTitle || r.script.title, name: r.script.title, category, aliases,
    script: r.script, source,
  }
}

// Shipped scripts are compiled when first asked for: thirty at once would
// hold up the page's first paint.
const shipped = new Map(BUILTIN_SCRIPTS.map((b) => [`pine:${b.key}`, b]))

const userSources = new Map<string, UserScript>()

/** The user's scripts as they are now; those that changed compile again. */
export function setUserScripts(scripts: UserScript[]) {
  const seen = new Set<string>()
  for (const s of scripts) {
    const kind = `user:${s.id}`
    seen.add(kind)
    const old = userSources.get(kind)
    if (old && old.source === s.source && old.name === s.name) continue
    userSources.set(kind, s)
    defs.delete(kind)
  }
  for (const kind of [...userSources.keys()]) {
    if (!seen.has(kind)) {
      userSources.delete(kind)
      defs.delete(kind)
    }
  }
}

export function indicatorDef(kind: string): IndicatorDef | null {
  const have = defs.get(kind)
  if (have) return have
  const b = shipped.get(kind)
  const u = userSources.get(kind)
  const def = b
    ? fromPine(kind, b.category, b.aliases, b.source, b.key)
    : u
      ? fromPine(kind, 'mine', '', u.source, u.name)
      : null
  if (def) defs.set(kind, def)
  return def
}

export function allIndicators(): IndicatorDef[] {
  const kinds = [...userSources.keys(), ...NATIVE.map((n) => n.key), ...shipped.keys()]
  return kinds.map(indicatorDef).filter((d): d is IndicatorDef => d !== null)
}

export function makeRunner(def: IndicatorDef): Runner | null {
  const native = NATIVE.find((n) => n.key === def.kind)
  if (native) return nativeRunner(native)
  return def.script ? createRunner(def.script) : null
}

export function newIndicator(kind: string, inputs: Record<string, InputValue> = {}): IndicatorConf {
  return { uid: uid(), kind, inputs }
}

/** Inputs of the native indicators that say how they look rather than what
 *  they work out. */
const LEVELS = new Set(['hi', 'lo', 'va', 'width', 'bars', 'ratio'])

/** "EMA 21", "BB 20 2": the short name and its numbers. */
export function indicatorTitle(conf: IndicatorConf, def: IndicatorDef | null): string {
  if (!def?.script) return def?.name ?? conf.kind
  const nums = def.script.inputs
    .filter((i) => (i.kind === 'int' || i.kind === 'float') && !LEVELS.has(i.id))
    .map((i) => String(conf.inputs[i.id] ?? i.def))
    .filter((v) => v !== '0') // an offset or a stop that is not used
    .slice(0, 4)
  return [def.short, ...nums].join(' ')
}
