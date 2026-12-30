import { useState } from 'react'
import { listIds, workspace } from '../../chart/workspace'
import { useStore } from '../../lib/tinyStore'
import { useMarketSearch } from '../chart/SearchDialogs'
import { Icon, Modal } from '../chart/ui'

/** The markets a question is about, as chips, and a search to add more. */
export function MarketPicker({ ids, onChange, most }: { ids: string[]; onChange: (ids: string[]) => void; most: number }) {
  const [open, setOpen] = useState(false)
  const lists = useStore(workspace, (s) => s.lists.lists)
  const add = (more: string[]) => onChange([...new Set([...ids, ...more])].slice(0, most))
  return (
    <div className="cw-chips lab-markets">
      {ids.map((id) => (
        <button key={id} type="button" className="on" title={`Take ${id} out`} onClick={() => onChange(ids.filter((i) => i !== id))}>
          {id.slice(id.indexOf(':') + 1)} <span className="cw-dim">{id.slice(0, id.indexOf(':'))}</span> <Icon name="x" size={10} />
        </button>
      ))}
      <button type="button" onClick={() => setOpen(true)}>+ Market</button>
      {lists.some((l) => listIds(l).length > 0) && (
        <select className="cw-plain" aria-label="Add a watchlist" value="" onChange={(e) => add(listIds(lists.find((l) => l.id === e.target.value) ?? { id: '', name: '', sections: [] }))}>
          <option value="">+ Watchlist</option>
          {lists.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
      )}
      {open && <Search onClose={() => setOpen(false)} ids={ids} full={ids.length >= most} toggle={(id) => (ids.includes(id) ? onChange(ids.filter((i) => i !== id)) : add([id]))} />}
    </div>
  )
}

function Search({ onClose, ids, full, toggle }: { onClose: () => void; ids: string[]; full: boolean; toggle: (id: string) => void }) {
  const [q, setQ] = useState('')
  const { hits, busy, error } = useMarketSearch(q)
  return (
    <Modal title="Add markets" onClose={onClose} wide>
      <input
        autoFocus className="trade-input cw-big" placeholder="Symbol or name: BBCA, gold, Bitcoin, Apple" value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && hits[0]) toggle(hits[0].id)
        }}
      />
      <div className="cw-list tall">
        {hits.map((h) => {
          const has = ids.includes(h.id)
          return (
            <button key={h.id} type="button" className="cw-hit lab-hit" aria-pressed={has} disabled={full && !has} onClick={() => toggle(h.id)}>
              <b>{h.code}</b>
              <span className="cw-ell">{h.name}</span>
              <span className="cw-dim">{h.exchange || h.id.slice(0, h.id.indexOf(':'))}</span>
              {has && <Icon name="check" size={14} />}
            </button>
          )
        })}
        {error ? <div className="cw-err cw-pad">{error}</div> : !busy && hits.length === 0 && <div className="empty cw-pad">Nothing found.</div>}
      </div>
    </Modal>
  )
}
