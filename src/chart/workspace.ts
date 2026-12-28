import { getJson } from '../lib/api'
import { applyTheme } from '../lib/prefs'
import { createStore } from '../lib/tinyStore'
import { setUserScripts, newIndicator, type UserScript } from './registry'
import { chosenHours } from './sessions'
import { BROWSER_TZ } from './time'
import type { CellConf, Drawing, DrawingStyle, IndicatorConf, Replay } from './types'
import { uid } from './util'

/** Everything the chart workspace remembers. It is kept in the browser at
 *  once and in the backend's workspace documents a moment later, so another
 *  browser finds it too; the newer copy wins when they differ. */

// ------------------------------------------------------------------ shapes

export interface SyncConf {
  symbol: boolean
  interval: boolean
  crosshair: boolean
  time: boolean
}

export interface LayoutDoc {
  layout: string
  /** shares of each split of each layout, by its place in the tree */
  sizes: Record<string, number[][]>
  cells: CellConf[]
  active: number
  sync: SyncConf
  saved: { id: string; name: string; layout: string; cells: CellConf[] }[]
  templates: { id: string; name: string; indicators: IndicatorConf[] }[]
}

export type FlagColor = 'red' | 'blue' | 'green' | 'orange' | 'purple'
export const FLAGS: Record<FlagColor, string> = {
  red: '#e66767', blue: '#3987e5', green: '#0ca30c', orange: '#fab219', purple: '#a06be0',
}

export interface WatchSection {
  title: string
  ids: string[]
}
export interface WatchList {
  id: string
  name: string
  sections: WatchSection[]
}

export interface ListsDoc {
  lists: WatchList[]
  active: string
  flags: Record<string, FlagColor>
}

export interface SettingsDoc {
  theme: 'dark' | 'black' | 'light'
  /** candle colours */
  up: string
  down: string
  /** '' follows the browser's zone, 'exchange' each market's own */
  tz: string
  grid: boolean
  highLow: boolean
  countdown: boolean
  /** CME futures by their regular trading hours only */
  futuresRth: boolean
  /** US stocks with their pre-market and after-hours */
  stocksExt: boolean
  /** the bar that trades on the paper account */
  paper: boolean
  /** 0 sizes bricks by ATR(14) */
  renkoBox: number
  magnet: 0 | 1 | 2
  stayInTool: boolean
  lockDrawings: boolean
  hideDrawings: boolean
  rail: boolean
  /** intervals of the menu, custom ones included */
  intervals: string[]
  starred: string[]
  starredTools: string[]
  toolStyles: Record<string, DrawingStyle>
  panel: PanelKey | null
  panelW: number
  bottomH: number
  notify: boolean
}

export type PanelKey = 'watchlist' | 'depth' | 'alerts' | 'notes' | 'news' | 'objects'

export interface Note {
  id: string
  ts: number
  price: number | null
  interval: string
  text: string
}

export interface WorkspaceState {
  layout: LayoutDoc
  lists: ListsDoc
  settings: SettingsDoc
  /** by market id */
  drawings: Record<string, Drawing[]>
  scripts: UserScript[]
  notes: Record<string, Note[]>
}

type DocKey = keyof WorkspaceState

// ---------------------------------------------------------------- defaults

const ind = (kind: string, inputs = {}, height?: number): IndicatorConf => ({ ...newIndicator(kind, inputs), height })

const cell = (id: string, interval = '1h'): CellConf => ({
  id, interval, type: 'candles', compare: [],
  scale: { log: false, percent: false, invert: false },
  indicators: [ind('ema', { len: 21 }), ind('vol', {}, 0.15)],
})

export const defaults = (): WorkspaceState => ({
  layout: {
    layout: 's', sizes: {}, active: 0,
    cells: ['BINANCE:BTCUSDT', 'BINANCE:ETHUSDT', 'IDX:COMPOSITE', 'CMD:XAUUSD', 'US:NVDA', 'FX:USDIDR', 'IDX:BBCA', 'US:AAPL'].map(
      (id) => cell(id, id.startsWith('BINANCE') ? '1h' : '1d'),
    ),
    sync: { symbol: false, interval: false, crosshair: true, time: false },
    saved: [], templates: [],
  },
  lists: {
    active: 'main', flags: {},
    lists: [{
      id: 'main', name: 'Watchlist',
      sections: [
        { title: 'Crypto', ids: ['BINANCE:BTCUSDT', 'BINANCE:ETHUSDT', 'BINANCE:SOLUSDT', 'BINANCE:BTCUSDT.P'] },
        { title: 'IDX', ids: ['IDX:COMPOSITE', 'IDX:BBCA', 'IDX:BBRI', 'IDX:TLKM', 'IDX:ASII'] },
        { title: 'US', ids: ['US:NVDA', 'US:AAPL', 'US:MSFT', 'US:TSLA', 'US:SPY'] },
        { title: 'Macro', ids: ['CMD:XAUUSD', 'CMD:WTIUSD', 'FX:USDIDR', 'FX:EURUSD', 'TVC:DXY', 'CBOE:VIX'] },
      ],
    }],
  },
  settings: {
    theme: 'dark', up: '#0ca30c', down: '#e66767', tz: '', grid: true, highLow: true, countdown: true,
    futuresRth: false, stocksExt: false, paper: false,
    renkoBox: 0, magnet: 0, stayInTool: false, lockDrawings: false, hideDrawings: false, rail: true,
    intervals: ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '12h', '1d', '1w', '1M'],
    starred: ['5m', '15m', '1h', '4h', '1d'], starredTools: ['hline', 'range', 'avwap'],
    toolStyles: {}, panel: 'watchlist', panelW: 320, bottomH: 300, notify: false,
  },
  drawings: {},
  scripts: [],
  notes: {},
})

// ------------------------------------------------------------- persistence

const DOCS: DocKey[] = ['layout', 'lists', 'settings', 'drawings', 'scripts', 'notes']
const storeKey = (k: DocKey) => `quant.chart.${k}`

interface Saved<T> {
  at: number
  data: T
}

/** Fields a newer version added come from the defaults. */
function merge<K extends DocKey>(key: K, base: WorkspaceState[K], data: unknown): WorkspaceState[K] {
  if (Array.isArray(base)) return (Array.isArray(data) ? data : base) as WorkspaceState[K]
  if (!data || typeof data !== 'object') return base
  if (key === 'drawings' || key === 'notes') return data as WorkspaceState[K]
  const out = { ...base, ...data } as WorkspaceState[K]
  if (key === 'layout') {
    const l = out as LayoutDoc
    const d = base as LayoutDoc
    if (!Array.isArray(l.cells) || l.cells.length < 8) l.cells = d.cells.map((c, i) => l.cells?.[i] ?? c)
  }
  return out
}

const savedAt: Partial<Record<DocKey, number>> = {}
/** documents this browser had when the page opened */
const had = new Set<DocKey>()

function loadLocal(): WorkspaceState {
  const out = defaults()
  for (const k of DOCS) {
    try {
      const raw = localStorage.getItem(storeKey(k))
      if (!raw) continue
      const s = JSON.parse(raw) as Saved<unknown>
      savedAt[k] = s.at
      had.add(k)
      ;(out as unknown as Record<string, unknown>)[k] = merge(k, out[k], s.data)
    } catch {
      /* unreadable: the defaults stand */
    }
  }
  return out
}

export const workspace = createStore<WorkspaceState>(loadLocal())
setUserScripts(workspace.get().scripts)
// before any chart follows the store, so that they find the hours chosen
const putHours = () => {
  const { futuresRth, stocksExt } = workspace.get().settings
  chosenHours.rth = futuresRth
  chosenHours.ext = stocksExt
}
putHours()
workspace.subscribe(putHours)

export const saveState = createStore<{ error: string | null; server: boolean }>({ error: null, server: false })

const API = import.meta.env.VITE_API_URL ?? ''
const timers: Partial<Record<DocKey, ReturnType<typeof setTimeout>>> = {}
let applying = false
let synced = false

async function push(k: DocKey) {
  // not before the backend's copy was read: a new browser's defaults would
  // go over it
  if (!synced) await pullWorkspace()
  if (!synced) return
  const body: Saved<unknown> = { at: savedAt[k] ?? Date.now(), data: workspace.get()[k] }
  try {
    const res = await fetch(`${API}/api/workspace/chart/${k}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? String(res.status))
    saveState.set({ error: null, server: true })
  } catch (e) {
    // the browser still has it; the next change tries again
    saveState.set({ error: e instanceof Error ? e.message : String(e), server: false })
  }
}

let last = workspace.get()
workspace.subscribe(() => {
  const now = workspace.get()
  for (const k of DOCS) {
    if (now[k] === last[k]) continue
    if (k === 'scripts') setUserScripts(now.scripts)
    if (k === 'settings') applyTheme(now.settings.theme)
    if (applying) continue
    savedAt[k] = Date.now()
    try {
      localStorage.setItem(storeKey(k), JSON.stringify({ at: savedAt[k], data: now[k] }))
    } catch (e) {
      saveState.set({ error: `Browser storage is full: ${e instanceof Error ? e.message : e}` })
    }
    clearTimeout(timers[k])
    timers[k] = setTimeout(() => void push(k), 1500)
  }
  last = now
})

/** Take from the backend what it has newer than this browser. Once a page,
 *  and again with the next change while it does not answer. */
let pulled: Promise<void> | null = null
export function pullWorkspace(): Promise<void> {
  pulled ??= (async () => {
    try {
      const r = await getJson<{ items: { id: string; body: Saved<unknown> }[] }>('/api/workspace/chart')
      saveState.set({ server: true, error: null })
      const patch: Partial<WorkspaceState> = {}
      const base = defaults()
      const theirs = new Set<string>()
      for (const it of r.items) {
        const k = it.id as DocKey
        if (!DOCS.includes(k) || !it.body || typeof it.body.at !== 'number') continue
        theirs.add(k)
        if (it.body.at > (savedAt[k] ?? 0) || !had.has(k)) {
          savedAt[k] = it.body.at
          ;(patch as Record<string, unknown>)[k] = merge(k, base[k], it.body.data)
        } else if (it.body.at < (savedAt[k] ?? 0)) void push(k)
      }
      synced = true
      for (const k of DOCS) if (!theirs.has(k) && savedAt[k]) void push(k)
      applying = true
      workspace.set(patch)
      applying = false
    } catch (e) {
      // no backend, or one without workspaces: the browser's copy is used
      pulled = null
      saveState.set({ error: e instanceof Error ? e.message : String(e), server: false })
    }
  })()
  return pulled
}

/** Everything in one file, for another machine. */
export const exportWorkspace = () =>
  JSON.stringify({ app: 'sourdough-milk-quant', version: 1, workspace: workspace.get() }, null, 1)

export function importWorkspace(json: string) {
  const f = JSON.parse(json) as { app?: string; workspace?: Partial<WorkspaceState> }
  if (f.app !== 'sourdough-milk-quant' || !f.workspace) throw new Error('This is not a workspace file')
  const base = defaults()
  const next: Partial<WorkspaceState> = {}
  for (const k of DOCS) {
    if (f.workspace[k] !== undefined) (next as Record<string, unknown>)[k] = merge(k, base[k], f.workspace[k])
  }
  workspace.set(next)
}

// ---------------------------------------------------------------- session

export type Dialog =
  | { k: 'search'; text: string; mode: 'open' | 'compare' | 'watch' }
  | { k: 'interval'; text: string }
  | { k: 'indicators' }
  | { k: 'indicator'; cell: number; uid: string }
  | { k: 'drawing'; market: string; id: string }
  | { k: 'editor'; id: string | null; source?: string }
  | { k: 'alert'; market: string; price: number | null; id?: number; drawing?: string }
  | { k: 'intraday'; market: string; t: number }
  | { k: 'settings' }
  | { k: 'goto' }
  | { k: 'shortcuts' }

/** What a reload forgets. */
export interface SessionState {
  tool: string | null
  selected: string | null
  dialog: Dialog | null
  maximized: number | null
  /** pane shown alone in a cell, by cell index */
  replay: Replay | null
  picking: boolean
  focus: { t: number } | null
  bottom: 'strategy' | null
  toast: { text: string; bad?: boolean } | null
  /** backtest dates, ms */
  btFrom: number | null
  btTo: number | null
}

export const session = createStore<SessionState>({
  tool: null, selected: null, dialog: null, maximized: null, replay: null, picking: false,
  focus: null, bottom: null, toast: null, btFrom: null, btTo: null,
})

let toastTimer: ReturnType<typeof setTimeout> | undefined
export function toast(text: string, bad = false) {
  clearTimeout(toastTimer)
  session.set({ toast: { text, bad } })
  toastTimer = setTimeout(() => session.set({ toast: null }), bad ? 6000 : 3000)
}

// ----------------------------------------------------------------- changes

export const patchLayout = (p: Partial<LayoutDoc>) =>
  workspace.set((s) => ({ layout: { ...s.layout, ...p } }))

export const patchSettings = (p: Partial<SettingsDoc>) =>
  workspace.set((s) => ({ settings: { ...s.settings, ...p } }))

export const patchLists = (p: Partial<ListsDoc>) =>
  workspace.set((s) => ({ lists: { ...s.lists, ...p } }))

export const activeCell = () => {
  const l = workspace.get().layout
  return l.cells[l.active] ?? l.cells[0]
}

/** Change a chart; its market and interval go to the others when synced. */
export function patchCell(i: number, p: Partial<CellConf>) {
  workspace.set((s) => {
    const { sync } = s.layout
    return {
      layout: {
        ...s.layout,
        cells: s.layout.cells.map((c, k) => {
          if (k === i) return { ...c, ...p }
          const q: Partial<CellConf> = {}
          if (sync.symbol && p.id) q.id = p.id
          if (sync.interval && p.interval) q.interval = p.interval
          return p.id || p.interval ? { ...c, ...q } : c
        }),
      },
    }
  })
}

export const patchActive = (p: Partial<CellConf>) => patchCell(workspace.get().layout.active, p)

export const openMarket = (id: string) => {
  patchActive({ id })
  session.set({ selected: null })
}

export function patchIndicator(cellIdx: number, uid_: string, p: Partial<IndicatorConf>) {
  const c = workspace.get().layout.cells[cellIdx]
  if (c) patchCell(cellIdx, { indicators: c.indicators.map((x) => (x.uid === uid_ ? { ...x, ...p } : x)) })
}

export function addIndicator(kind: string) {
  const c = activeCell()
  patchActive({ indicators: [...c.indicators, newIndicator(kind)] })
}

export function removeIndicator(cellIdx: number, uid_: string) {
  const c = workspace.get().layout.cells[cellIdx]
  if (c) patchCell(cellIdx, { indicators: c.indicators.filter((x) => x.uid !== uid_) })
}

// ---- drawings, with undo

const undo: { market: string; list: Drawing[] }[] = []
const redo: { market: string; list: Drawing[] }[] = []

/** Told of the user's own changes, not of a workspace read or imported. */
export const drawingFns = new Set<(market: string) => void>()

/** What was changed last, so that a slider's many small steps undo as one. */
let run = { id: '', at: 0 }

export function setDrawings(market: string, list: Drawing[], id = '') {
  const all = workspace.get().drawings
  const now = Date.now()
  if (!id || run.id !== id || now - run.at > 700) {
    undo.push({ market, list: all[market] ?? [] })
    if (undo.length > 100) undo.shift()
  }
  run = { id, at: now }
  redo.length = 0
  const next = { ...all, [market]: list }
  if (list.length === 0) delete next[market]
  workspace.set({ drawings: next })
  drawingFns.forEach((fn) => fn(market))
}

function step(from: typeof undo, to: typeof undo) {
  run.id = ''
  const s = from.pop()
  if (!s) return
  const all = workspace.get().drawings
  to.push({ market: s.market, list: all[s.market] ?? [] })
  const next = { ...all, [s.market]: s.list }
  if (s.list.length === 0) delete next[s.market]
  workspace.set({ drawings: next })
  session.set({ selected: null })
  drawingFns.forEach((fn) => fn(s.market))
}
export const undoDrawing = () => step(undo, redo)
export const redoDrawing = () => step(redo, undo)

export const drawingsOf = (market: string) => workspace.get().drawings[market] ?? []

export const changeDrawing = (market: string, d: Drawing) =>
  setDrawings(market, drawingsOf(market).map((x) => (x.id === d.id ? d : x)), d.id)

export function removeDrawing(market: string, id: string) {
  setDrawings(market, drawingsOf(market).filter((x) => x.id !== id))
  if (session.get().selected === id) session.set({ selected: null })
}

let clipboard: Drawing | null = null
export function copyDrawing(market: string, id: string) {
  clipboard = drawingsOf(market).find((x) => x.id === id) ?? clipboard
}
/** A copy, a little lower so that it does not hide the first. */
export function pasteDrawing(market: string) {
  if (!clipboard) return
  const ps = clipboard.points.map((p) => p.p)
  const off = (Math.max(...ps) - Math.min(...ps)) * 0.1 || Math.abs(ps[0]) * 0.005
  const d: Drawing = { ...clipboard, id: uid(), locked: false, points: clipboard.points.map((p) => ({ t: p.t, p: p.p - off })) }
  setDrawings(market, [...drawingsOf(market), d])
  session.set({ selected: d.id })
}

// ---- lists

export const activeList = (l: ListsDoc) => l.lists.find((x) => x.id === l.active) ?? l.lists[0]
export const listIds = (l: WatchList) => l.sections.flatMap((s) => s.ids)

export function patchList(id: string, fn: (l: WatchList) => WatchList) {
  workspace.set((s) => ({ lists: { ...s.lists, lists: s.lists.lists.map((l) => (l.id === id ? fn(l) : l)) } }))
}

export function watchMarket(market: string) {
  const l = activeList(workspace.get().lists)
  if (listIds(l).includes(market)) return
  patchList(l.id, (x) => {
    const sections = x.sections.length ? x.sections : [{ title: '', ids: [] }]
    return { ...x, sections: sections.map((s, i) => (i === sections.length - 1 ? { ...s, ids: [...s.ids, market] } : s)) }
  })
}

export function unwatchMarket(market: string) {
  const l = activeList(workspace.get().lists)
  patchList(l.id, (x) => ({ ...x, sections: x.sections.map((s) => ({ ...s, ids: s.ids.filter((i) => i !== market) })) }))
}

export const displayZone = (tz: string, exchange: string) => (tz === 'exchange' ? exchange : tz || BROWSER_TZ)

/** The market id of the original pages' (group, symbol) pair. */
export function marketIdOf(group: string, symbol: string): string {
  const s = symbol.toUpperCase()
  if (s === '^JKSE') return 'IDX:COMPOSITE'
  if (s.endsWith('.JK')) return `IDX:${s.slice(0, -3)}`
  if (group === 'crypto') return `BINANCE:${s}`
  if (group === 'commodity') return `CMD:${s}`
  if (group === 'forex') return `FX:${s.replace('/', '')}`
  if (s.startsWith('^') || s.includes('.') || s.includes('=')) return `YAHOO:${s}`
  return `US:${s}`
}
