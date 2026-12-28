import { useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { useExtended, useInfo } from '../../chart/bench'
import { socket } from '../../chart/feed'
import { PARTS } from '../../chart/sessions'
import type { MarketQuote } from '../../chart/types'
import { fmtDec, fmtShort, uid } from '../../chart/util'
import {
  activeList, FLAGS, listIds, openMarket, patchList, patchLists, session, toast, unwatchMarket, workspace,
  type FlagColor, type WatchList,
} from '../../chart/workspace'
import { getJson } from '../../lib/api'
import { useStore } from '../../lib/tinyStore'
import { IconBtn, MenuList, pctClass, Popover, type MenuItem } from './ui'

/** Live quotes of a set of markets, refreshed over the shared socket. */
export function useQuotes(ids: string[]): Map<string, MarketQuote> {
  const map = useRef(new Map<string, MarketQuote>())
  const [, again] = useReducer((x: number) => x + 1, 0)
  const key = ids.join(',')
  useEffect(() => {
    if (!key) return
    let frame = 0
    const stop = socket.quotes(key.split(','), (qs) => {
      for (const q of qs) map.current.set(q.id, q)
      frame ||= requestAnimationFrame(() => {
        frame = 0
        again()
      })
    })
    return () => {
      cancelAnimationFrame(frame)
      stop()
    }
  }, [key])
  return map.current
}

/** Enough decimals for the price's size, when the market is not known. */
export const priceDecimals = (p: number) => (p >= 1000 ? 2 : p >= 1 ? (Number.isInteger(p * 100) ? 2 : 4) : 6)

type Sort = 'list' | 'code' | 'price' | 'pct' | 'volume'

export function Watchlist() {
  const lists = useStore(workspace, (s) => s.lists)
  const open = useStore(workspace, (s) => s.layout.cells[s.layout.active].id)
  const list = activeList(lists)
  const ids = useMemo(() => listIds(list), [list])
  const quotes = useQuotes(ids)
  const [sort, setSort] = useState<{ by: Sort; down: boolean }>({ by: 'list', down: true })
  const [only, setOnly] = useState<FlagColor | null>(null)
  const [folded, setFolded] = useState<string[]>([])
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null)
  const [head, setHead] = useState<{ x: number; y: number } | null>(null)
  const drag = useRef<string | null>(null)
  const file = useRef<HTMLInputElement>(null)
  const move = useRef(list)
  move.current = list

  // the arrows go through the list while it has the focus
  const step = (by: number) => {
    const shown = ids.filter((id) => !only || lists.flags[id] === only)
    const i = shown.indexOf(open)
    const next = shown[(i + by + shown.length) % shown.length]
    if (next) openMarket(next)
  }

  const drop = (before: string | null, section: number) => {
    const id = drag.current
    drag.current = null
    if (!id || id === before) return
    patchList(list.id, (l) => {
      const sections = l.sections.map((s) => ({ ...s, ids: s.ids.filter((x) => x !== id) }))
      const to = sections[section].ids
      const at = before ? to.indexOf(before) : to.length
      to.splice(at < 0 ? to.length : at, 0, id)
      return { ...l, sections }
    })
  }

  const row = (id: string, section: number) => {
    const q = quotes.get(id)
    const [ex, code] = [id.slice(0, id.indexOf(':')), id.slice(id.indexOf(':') + 1)]
    const flag = lists.flags[id]
    return (
      <div
        key={id} className={`cw-watch${id === open ? ' on' : ''}`} draggable title={q?.error ?? `${id}${q && q.delay_secs ? ` · ${Math.round(q.delay_secs / 60)} min late` : ''}`}
        onClick={() => openMarket(id)} onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, id }) }}
        onDragStart={(e) => { drag.current = id; e.dataTransfer.setData('text/market', id) }}
        onDragOver={(e) => drag.current && e.preventDefault()} onDrop={(e) => { e.preventDefault(); drop(id, section) }}
      >
        <span className="cw-watch-code">
          {flag && <span className="cw-flag" style={{ background: FLAGS[flag] }} />}
          <b>{code}</b><i>{ex}</i>
        </span>
        <span className="num">{q && !q.error ? fmtDec(q.price, priceDecimals(q.price)) : q?.error ? '—' : '…'}</span>
        <span className={`num ${pctClass(q?.change_pct)}`}>{q?.change_pct != null ? `${q.change_pct >= 0 ? '+' : ''}${q.change_pct.toFixed(2)}%` : ''}</span>
      </div>
    )
  }

  const val = (id: string): number | string => {
    const q = quotes.get(id)
    if (sort.by === 'code') return id.slice(id.indexOf(':') + 1)
    return (sort.by === 'price' ? q?.price : sort.by === 'pct' ? q?.change_pct : q?.volume) ?? -Infinity
  }
  const seen = (id: string) => !only || lists.flags[id] === only
  const sorted = sort.by === 'list' ? null : ids.filter(seen).sort((a, b) => {
    const [x, y] = [val(a), val(b)]
    return (x < y ? -1 : x > y ? 1 : 0) * (sort.down ? -1 : 1)
  })
  const by = (k: Sort, label: string, cls = '') => (
    <button type="button" className={cls} onClick={() => setSort(sort.by !== k ? { by: k, down: k !== 'code' } : sort.down === (k !== 'code') ? { by: k, down: !sort.down } : { by: 'list', down: true })}>
      {label}{sort.by === k ? (sort.down ? ' ↓' : ' ↑') : ''}
    </button>
  )

  const setFlag = (id: string, f: FlagColor | null) => {
    const flags = { ...lists.flags }
    if (f) flags[id] = f
    else delete flags[id]
    patchLists({ flags })
  }
  const importList = async (f: File) => {
    // TradingView's export: EX:CODE by comma or line, ###Section heads
    const words = (await f.text()).split(/[\n,]+/).map((s) => s.trim()).filter(Boolean)
    const sections = [{ title: '', ids: [] as string[] }]
    const have = new Set<string>()
    for (const w of words) {
      if (w.startsWith('###')) sections.push({ title: w.slice(3).trim(), ids: [] })
      else if (/^[\w]+:\S+$/.test(w) && !have.has(w.toUpperCase())) {
        have.add(w.toUpperCase())
        sections[sections.length - 1].ids.push(w.toUpperCase())
      }
    }
    if (have.size === 0) return toast('No EXCHANGE:SYMBOL entries in that file', true)
    const l: WatchList = { id: uid(), name: f.name.replace(/\.\w+$/, ''), sections: sections.filter((s) => s.ids.length) }
    patchLists({ lists: [...lists.lists, l], active: l.id })
    toast(`${have.size} symbols imported`)
  }

  const headItems: MenuItem[] = [
    ...lists.lists.map((l) => ({ label: l.name, on: l.id === list.id, run: () => patchLists({ active: l.id }) })),
    { sep: true },
    { label: 'New list…', run: () => {
      const name = window.prompt('Name of the list')?.trim()
      if (name) { const id = uid(); patchLists({ lists: [...lists.lists, { id, name, sections: [{ title: '', ids: [] }] }], active: id }) }
    } },
    { label: 'Rename…', run: () => { const name = window.prompt('Name of the list', list.name)?.trim(); if (name) patchList(list.id, (l) => ({ ...l, name })) } },
    { label: 'New section…', run: () => { const title = window.prompt('Name of the section')?.trim(); if (title) patchList(list.id, (l) => ({ ...l, sections: [...l.sections, { title, ids: [] }] })) } },
    { label: 'Import from a file…', run: () => file.current?.click() },
    { label: 'Copy the symbols', run: () => void navigator.clipboard?.writeText(list.sections.map((s) => (s.title ? `###${s.title},` : '') + s.ids.join(',')).join(',')).then(() => toast('Copied')) },
    { sep: true },
    { label: `Delete ${list.name}`, bad: true, disabled: lists.lists.length < 2, run: () => {
      if (!window.confirm(`Delete the list ${list.name}?`)) return
      const rest = lists.lists.filter((l) => l.id !== list.id)
      patchLists({ lists: rest, active: rest[0].id })
    } },
  ]

  return (
    <div className="cw-panel" tabIndex={0} onKeyDown={(e) => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
      e.preventDefault()
      e.stopPropagation()
      step(e.key === 'ArrowDown' ? 1 : -1)
    }}>
      <div className="cw-panel-head">
        <button type="button" className="cw-tb" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setHead({ x: r.left, y: r.bottom + 2 }) }}><b>{list.name}</b> ⌄</button>
        <span className="cw-grow" />
        <IconBtn icon="plus" label="Add symbols" onClick={() => session.set({ dialog: { k: 'search', text: '', mode: 'watch' } })} />
      </div>
      <div className="cw-flags">
        {(Object.keys(FLAGS) as FlagColor[]).filter((f) => ids.some((id) => lists.flags[id] === f)).map((f) => (
          <button key={f} type="button" title={`Only the ${f} ones`} aria-pressed={only === f} className={only === f ? 'on' : ''} style={{ background: FLAGS[f] }} onClick={() => setOnly(only === f ? null : f)} />
        ))}
      </div>
      <div className="cw-watch head">{by('code', 'Symbol')}{by('price', 'Last', 'num')}{by('pct', 'Chg %', 'num')}</div>
      <div className="cw-scroll">
        {sorted ? sorted.map((id) => row(id, list.sections.findIndex((s) => s.ids.includes(id)))) : list.sections.map((s, i) => {
          const fold = folded.includes(`${list.id}${i}`)
          return (
            <div key={i}>
              {(s.title || i > 0) && (
                <div className="cw-section" onDragOver={(e) => drag.current && e.preventDefault()} onDrop={() => drop(null, i)}
                  onClick={() => setFolded(fold ? folded.filter((x) => x !== `${list.id}${i}`) : [...folded, `${list.id}${i}`])}>
                  {fold ? '▸' : '▾'} {s.title || 'Others'}
                  <span className="cw-grow" />
                  <IconBtn icon="x" size={11} label="Remove the section, keep its symbols" onClick={(e) => {
                    e.stopPropagation()
                    patchList(list.id, (l) => {
                      const rest = l.sections.filter((_, k) => k !== i).map((x) => ({ ...x }))
                      const to = Math.max(0, i - 1)
                      if (rest.length === 0) return { ...l, sections: [{ title: '', ids: s.ids }] }
                      rest[to] = { ...rest[to], ids: [...rest[to].ids, ...s.ids] }
                      return { ...l, sections: rest }
                    })
                  }} />
                </div>
              )}
              {!fold && s.ids.filter(seen).map((id) => row(id, i))}
            </div>
          )
        })}
        {ids.length === 0 && <div className="empty">Nothing here yet. Add symbols with +.</div>}
      </div>
      <MarketCard id={open} q={quotes.get(open)} />
      <input ref={file} type="file" accept=".txt,.csv" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void importList(f) }} />
      {head && <Popover x={head.x} y={head.y} onClose={() => setHead(null)}><MenuList close={() => setHead(null)} items={headItems} /></Popover>}
      {menu && (
        <Popover x={menu.x} y={menu.y} onClose={() => setMenu(null)}>
          <div className="cw-flags pick">
            {(Object.keys(FLAGS) as FlagColor[]).map((f) => <button key={f} type="button" title={`Flag ${f}`} className={lists.flags[menu.id] === f ? 'on' : ''} style={{ background: FLAGS[f] }} onClick={() => { setFlag(menu.id, lists.flags[menu.id] === f ? null : f); setMenu(null) }} />)}
          </div>
          <MenuList close={() => setMenu(null)} items={[
            { label: 'Open', run: () => openMarket(menu.id) },
            { label: 'New alert…', run: () => { openMarket(menu.id); session.set({ dialog: { k: 'alert', market: menu.id, price: quotes.get(menu.id)?.price ?? null } }) } },
            { label: 'Compare on the chart', run: () => workspace.set((s) => ({ layout: { ...s.layout, cells: s.layout.cells.map((c, i) => (i === s.layout.active && c.id !== menu.id && !c.compare.includes(menu.id) ? { ...c, compare: [...c.compare, menu.id] } : c)) } })) },
            { sep: true },
            ...lists.lists.filter((l) => l.id !== list.id).map((l) => ({ label: `Copy to ${l.name}`, disabled: listIds(l).includes(menu.id), run: () => patchList(l.id, (x) => ({ ...x, sections: x.sections.length ? x.sections.map((s, i) => (i === 0 ? { ...s, ids: [...s.ids, menu.id] } : s)) : [{ title: '', ids: [menu.id] }] })) })),
            { label: 'Remove from the list', bad: true, run: () => unwatchMarket(menu.id) },
          ]} />
        </Popover>
      )}
    </div>
  )
}

/** The open market in short, under the list. */
function MarketCard({ id, q }: { id: string; q: MarketQuote | undefined }) {
  const info = useInfo(id)
  const own = useQuotes(useMemo(() => (q ? [] : [id]), [q, id]))
  const x = q ?? own.get(id)
  const d = info.decimals
  const ext = useExtended(info)
  return (
    <div className="cw-card">
      <div><b>{info.code}</b> <span className="cw-dim">{info.name !== info.code ? info.name : ''}</span></div>
      <div className="cw-dim">{info.exchange}{info.type ? ` · ${info.type}` : ''}{info.currency ? ` · ${info.currency}` : ''}</div>
      {x && !x.error && (
        <>
          <div className="cw-card-price">{fmtDec(x.price, d)} <span className={pctClass(x.change_pct)}>{x.change_pct != null ? `${x.change_pct >= 0 ? '+' : ''}${x.change_pct.toFixed(2)}%` : ''}</span></div>
          <dl>
            {x.low != null && x.high != null && <><dt>Range</dt><dd>{fmtDec(x.low, d)} – {fmtDec(x.high, d)}</dd></>}
            {x.prev_close != null && <><dt>Before</dt><dd>{fmtDec(x.prev_close, d)}</dd></>}
            {x.volume != null && <><dt>Volume</dt><dd>{fmtShort(x.volume)}</dd></>}
            {ext?.session && ext.price != null && <><dt style={{ color: PARTS[ext.session].color }}>{PARTS[ext.session].name}</dt><dd>{fmtDec(ext.price, d)}{ext.change_pct != null && <span className={pctClass(ext.change_pct)}> {ext.change_pct >= 0 ? '+' : ''}{ext.change_pct.toFixed(2)}%</span>}</dd></>}
          </dl>
        </>
      )}
      <PerpLine id={id} on={info.perp} />
    </div>
  )
}

interface Perp {
  mark: number | null
  index: number | null
  funding_rate: number | null
  next_funding: number | null
  open_interest: number | null
  open_interest_value: number | null
}

/** Funding and open interest, for perpetuals. */
function PerpLine({ id, on }: { id: string; on: boolean }) {
  const [p, setP] = useState<Perp | null>(null)
  useEffect(() => {
    setP(null)
    if (!on) return
    let live = true
    const load = () =>
      getJson<Perp>(`/api/market/perp?id=${encodeURIComponent(id)}`).then((r) => live && setP(r)).catch(() => {})
    void load()
    const t = setInterval(load, 30_000)
    return () => {
      live = false
      clearInterval(t)
    }
  }, [id, on])
  if (!p) return null
  const left = p.next_funding ? Math.max(0, p.next_funding - Date.now()) : null
  return (
    <dl>
      {p.funding_rate != null && <><dt>Funding</dt><dd className={pctClass(p.funding_rate)}>{(p.funding_rate * 100).toFixed(4)}%{left !== null ? ` in ${Math.floor(left / 3.6e6)}h ${Math.floor((left % 3.6e6) / 6e4)}m` : ''}</dd></>}
      {p.open_interest_value != null ? <><dt>Open interest</dt><dd>${fmtShort(p.open_interest_value)}</dd></> : p.open_interest != null ? <><dt>Open interest</dt><dd>{fmtShort(p.open_interest)}</dd></> : null}
    </dl>
  )
}
