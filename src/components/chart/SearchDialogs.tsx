import { useEffect, useMemo, useRef, useState } from 'react'
import { searchMarkets } from '../../chart/feed'
import { intervalName, parseInterval } from '../../chart/interval'
import type { MarketHit } from '../../chart/types'
import {
  activeCell, activeList, listIds, openMarket, patchActive, session, unwatchMarket, watchMarket, workspace,
} from '../../chart/workspace'
import { useStore } from '../../lib/tinyStore'
import { errText, IconBtn, Modal } from './ui'

const close = () => session.set({ dialog: null })

const VENUES: { key: string; label: string }[] = [
  { key: '', label: 'All' }, { key: 'BINANCE', label: 'Binance' }, { key: 'BYBIT', label: 'Bybit' }, { key: 'OKX', label: 'OKX' },
  { key: 'US', label: 'US stocks' }, { key: 'IDX', label: 'IDX' }, { key: 'FX', label: 'Forex' }, { key: 'CMD', label: 'Commodities' },
  { key: 'CME', label: 'Futures' }, { key: 'TVC', label: 'Indices' }, { key: 'HKEX', label: 'Hong Kong' }, { key: 'TSE', label: 'Tokyo' },
]

/** Search over every market the backend knows, by code or name. */
export function useMarketSearch(text: string, ex = '') {
  const [state, set] = useState<{ hits: MarketHit[]; busy: boolean; error: string | null }>({ hits: [], busy: true, error: null })
  useEffect(() => {
    let on = true
    set((s) => ({ ...s, busy: true }))
    const t = setTimeout(() => {
      searchMarkets(text.trim(), ex)
        .then((hits) => on && set({ hits, busy: false, error: null }))
        .catch((e) => on && set({ hits: [], busy: false, error: errText(e) }))
    }, text ? 160 : 0)
    return () => {
      on = false
      clearTimeout(t)
    }
  }, [text, ex])
  return state
}

export function SearchDialog({ text, mode }: { text: string; mode: 'open' | 'compare' | 'watch' }) {
  const [q, setQ] = useState(text)
  const [ex, setEx] = useState('')
  const [at, setAt] = useState(0)
  const { hits, busy, error } = useMarketSearch(q, ex)
  const lists = useStore(workspace, (s) => s.lists)
  const watched = useMemo(() => new Set(listIds(activeList(lists))), [lists])
  const row = useRef<HTMLDivElement>(null)
  useEffect(() => setAt(0), [hits])
  useEffect(() => row.current?.scrollIntoView({ block: 'nearest' }), [at])

  const pick = (id: string) => {
    if (mode === 'compare') {
      const c = activeCell()
      if (id !== c.id && !c.compare.includes(id)) patchActive({ compare: [...c.compare, id] })
    } else if (mode === 'watch') {
      watchMarket(id)
      return // stays open, for adding several
    } else openMarket(id)
    close()
  }
  const typed = /^[A-Za-z]+:\S+$/.test(q.trim()) ? q.trim().toUpperCase() : null
  const title = { open: 'Symbol search', compare: 'Compare with', watch: 'Add to the watchlist' }[mode]

  return (
    <Modal title={title} onClose={close} wide>
      <input
        autoFocus className="trade-input cw-big" placeholder="Symbol or name: BTC, BBCA, gold, BINANCE:ETHUSDT.P" value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') setAt((i) => Math.min(i + 1, hits.length - 1))
          else if (e.key === 'ArrowUp') setAt((i) => Math.max(i - 1, 0))
          else if (e.key === 'Enter') {
            const id = hits[at]?.id ?? typed
            if (id) pick(id)
          } else return
          e.preventDefault()
        }}
      />
      <div className="cw-chips">
        {VENUES.map((v) => (
          <button key={v.key} type="button" className={v.key === ex ? 'on' : ''} onClick={() => setEx(v.key)}>{v.label}</button>
        ))}
      </div>
      <div className="cw-list tall" role="listbox">
        {hits.map((h, i) => (
          <div
            key={h.id} ref={i === at ? row : undefined} role="option" aria-selected={i === at}
            className={`cw-hit${i === at ? ' on' : ''}`} onPointerMove={() => i !== at && setAt(i)} onClick={() => pick(h.id)}
          >
            <b>{h.code}</b>
            <span className="cw-ell">{h.name}</span>
            <span className="cw-dim">{h.type}{h.delayed ? ' · late' : ''}</span>
            <span className="cw-ex">{h.exchange}</span>
            <IconBtn
              icon="star" size={14} on={watched.has(h.id)} label={watched.has(h.id) ? 'Take off the watchlist' : 'Add to the watchlist'}
              onClick={(e) => { e.stopPropagation(); (watched.has(h.id) ? unwatchMarket : watchMarket)(h.id) }}
            />
          </div>
        ))}
        {!busy && hits.length === 0 && (
          <div className="empty">
            {error ? `The search did not answer: ${error}` : 'Nothing found.'}
            {typed && <> <button type="button" className="analyze-link" onClick={() => pick(typed)}>Open {typed}</button></>}
          </div>
        )}
        {busy && hits.length === 0 && <div className="empty">Searching…</div>}
      </div>
    </Modal>
  )
}

/** Digits typed on the chart: the interval they mean, then Enter. */
export function IntervalDialog({ text }: { text: string }) {
  const [q, setQ] = useState(text)
  const iv = parseInterval(q)
  return (
    <Modal title="Interval" onClose={close}>
      <form onSubmit={(e) => { e.preventDefault(); if (iv) { patchActive({ interval: iv }); close() } }}>
        <input
          autoFocus className="trade-input cw-big" value={q} aria-label="Interval" onChange={(e) => setQ(e.target.value)}
          onFocus={(e) => e.target.setSelectionRange(q.length, q.length)}
        />
        <p className="pair-note">{iv ? `${intervalName(iv)} · Enter` : 'A number is minutes; 4h, 2D, 1W and 3M say their unit.'}</p>
      </form>
    </Modal>
  )
}
