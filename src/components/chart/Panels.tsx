import { useEffect, useMemo, useRef, useState } from 'react'
import { alertStore, conditionText, deleteAlert, updateAlert } from '../../chart/alerts'
import { activeEngine, useEngine, useInfo } from '../../chart/bench'
import { drawingTitle, toolOf } from '../../chart/drawings'
import { fetchNews, watchDepth, watchTrades, type MarketNews } from '../../chart/feed'
import { indicatorDef, indicatorTitle } from '../../chart/registry'
import { displayZone, drawingsOf, patchIndicator, removeDrawing, removeIndicator, session, setDrawings, toast, workspace, changeDrawing, openMarket } from '../../chart/workspace'
import { fmtClock, fmtStamp } from '../../chart/time'
import { fmtDec, fmtShort, uid } from '../../chart/util'
import { timeAgo } from '../../lib/format'
import { useStore } from '../../lib/tinyStore'
import { errText, IconBtn } from './ui'

const useMarketId = () => useStore(workspace, (s) => s.layout.cells[s.layout.active].id)

// ------------------------------------------------------------- order book

type Book = { bids: [number, number][]; asks: [number, number][] }

export function DepthPanel() {
  const id = useMarketId()
  const info = useInfo(id)
  const replay = useStore(session, (s) => s.replay?.id === id)
  const [book, setBook] = useState<Book | null>(null)
  const [tape, setTape] = useState<[number, number, number, 1 | -1][]>([])
  const [group, setGroup] = useState(1)
  const curve = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    setBook(null)
    setTape([])
    if (!info.depth) return
    // a book can change a hundred times a second; ten are shown
    let next: Book | null = null
    let trades: [number, number, number, 1 | -1][] = []
    const stops = [
      watchDepth(id, (d) => (next = d)),
      watchTrades(id, (t) => (trades = [...t.slice().reverse(), ...trades].slice(0, 60))),
    ]
    const t = setInterval(() => {
      if (next) setBook(next)
      next = null
      const got = trades
      trades = []
      if (got.length) setTape((old) => [...got, ...old].slice(0, 60))
    }, 120)
    return () => {
      stops.forEach((s) => s())
      clearInterval(t)
    }
  }, [id, info.depth])

  const step = info.tick * group
  const rows = useMemo(() => {
    const merge = (side: [number, number][], up: boolean) => {
      const by = new Map<number, number>()
      for (const [p, q] of side) {
        const k = up ? Math.ceil(p / step - 1e-9) : Math.floor(p / step + 1e-9)
        by.set(k, (by.get(k) ?? 0) + q)
      }
      let sum = 0
      return [...by].sort((a, b) => (up ? a[0] - b[0] : b[0] - a[0])).slice(0, 14).map(([k, q]) => ({ p: k * step, q, sum: (sum += q) }))
    }
    return book ? { asks: merge(book.asks, true), bids: merge(book.bids, false) } : null
  }, [book, step])

  // the depth curve: how much stands within each distance of the middle
  useEffect(() => {
    const el = curve.current
    if (!el || !book || book.bids.length === 0 || book.asks.length === 0) return
    const dpr = window.devicePixelRatio || 1
    const [w, h] = [el.clientWidth, el.clientHeight]
    el.width = w * dpr
    el.height = h * dpr
    const c = el.getContext('2d')
    if (!c) return
    c.scale(dpr, dpr)
    const css = getComputedStyle(el)
    const mid = (book.bids[0][0] + book.asks[0][0]) / 2
    const far = Math.max(mid - book.bids[book.bids.length - 1][0], book.asks[book.asks.length - 1][0] - mid) || 1
    const total = (s: [number, number][]) => s.reduce((x, r) => x + r[1], 0)
    const most = Math.max(total(book.bids), total(book.asks)) || 1
    const side = (s: [number, number][], dir: 1 | -1, color: string) => {
      let sum = 0
      let y = h
      c.beginPath()
      c.moveTo(w / 2, h)
      for (const [p, q] of s) {
        const x = w / 2 + (dir * Math.abs(p - mid) * w) / 2 / far
        c.lineTo(x, y)
        sum += q
        y = h - (sum / most) * (h - 4)
        c.lineTo(x, y)
      }
      c.strokeStyle = color
      c.stroke()
      c.lineTo(w / 2 + (dir * w) / 2, y)
      c.lineTo(w / 2 + (dir * w) / 2, h)
      c.globalAlpha = 0.18
      c.fillStyle = color
      c.fill()
      c.globalAlpha = 1
    }
    side(book.bids, -1, css.getPropertyValue('--up'))
    side(book.asks, 1, css.getPropertyValue('--down'))
  }, [book])

  if (replay) return <div className="cw-panel"><Head title="Order book" /><div className="empty">Closed while this market is being replayed: it would show the present.</div></div>
  if (!info.depth) return <div className="cw-panel"><Head title="Order book" /><div className="empty">No order book for {info.code}. Crypto markets have one.</div></div>
  const most = rows ? Math.max(rows.asks[rows.asks.length - 1]?.sum ?? 0, rows.bids[rows.bids.length - 1]?.sum ?? 0) || 1 : 1
  const bid = book?.bids.reduce((s, r) => s + r[1], 0) ?? 0
  const ask = book?.asks.reduce((s, r) => s + r[1], 0) ?? 0
  const spread = book && book.asks[0] && book.bids[0] ? book.asks[0][0] - book.bids[0][0] : null
  const line = (r: { p: number; q: number; sum: number }, side: 'ask' | 'bid') => (
    <div key={r.p} className={`cw-book ${side}`} onClick={() => session.set({ dialog: { k: 'alert', market: id, price: r.p } })} title="New alert at this price">
      <i style={{ width: `${(r.sum / most) * 100}%` }} />
      <span className="num">{fmtDec(r.p, info.decimals)}</span><span className="num">{fmtShort(r.q)}</span><span className="num cw-dim">{fmtShort(r.sum)}</span>
    </div>
  )
  return (
    <div className="cw-panel">
      <Head title={`Order book · ${info.code}`}>
        <select className="cw-plain" aria-label="Price step" value={group} onChange={(e) => setGroup(Number(e.target.value))}>
          {[1, 5, 10, 50, 100, 500, 1000].map((g) => <option key={g} value={g}>{Number((info.tick * g).toPrecision(6))}</option>)}
        </select>
      </Head>
      <canvas ref={curve} className="cw-curve" aria-label="Depth curve" />
      {!rows ? <div className="empty">Waiting for the book…</div> : (
        <>
          <div className="cw-book head"><span>Price</span><span className="num">Size</span><span className="num">Sum</span></div>
          {[...rows.asks].reverse().map((r) => line(r, 'ask'))}
          <div className="cw-spread">Spread {spread !== null ? fmtDec(spread, info.decimals) : '—'} · bids {((bid / (bid + ask || 1)) * 100).toFixed(0)}%</div>
          {rows.bids.map((r) => line(r, 'bid'))}
        </>
      )}
      <h4 className="cw-h4">Trades</h4>
      <div className="cw-scroll">
        {tape.map((t, i) => (
          <div key={`${t[0]}.${i}`} className="cw-book">
            <span className={`num ${t[3] > 0 ? 'delta-up' : 'delta-down'}`}>{fmtDec(t[1], info.decimals)}</span><span className="num">{fmtShort(t[2])}</span><span className="num cw-dim">{fmtClock(t[0], 'UTC', true)}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

export function Head({ title, children }: { title: React.ReactNode; children?: React.ReactNode }) {
  return <div className="cw-panel-head"><b>{title}</b><span className="cw-grow" />{children}</div>
}

// ----------------------------------------------------------------- alerts

export function AlertsPanel() {
  const { alerts, log, error } = useStore(alertStore, (s) => s)
  const id = useMarketId()
  const [mine, setMine] = useState(false)
  const act = (p: Promise<void>) => void p.catch((e) => toast(errText(e), true))
  const list = alerts.filter((a) => !mine || a.market === id)
  return (
    <div className="cw-panel">
      <Head title="Alerts">
        <label className="cw-check"><input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> this chart</label>
        <IconBtn icon="plus" label="New alert (Alt+A)" onClick={() => session.set({ dialog: { k: 'alert', market: id, price: null } })} />
      </Head>
      {error && <div className="cw-err cw-pad">Alerts could not be read: {error}</div>}
      <div className="cw-scroll">
        {list.length === 0 && !error && <div className="empty">No alerts. Press Alt+A, or the ⊕ beside a price on the chart.</div>}
        {list.map((a) => (
          <div key={a.id} className={`cw-alert${a.active ? '' : ' off'}`}>
            <div onClick={() => openMarket(a.market)}>
              <b>{a.market}</b> <span className="cw-dim">{a.interval}{a.once ? '' : ' · repeats'}{a.triggered_at ? ` · fired ${fmtStamp(a.triggered_at, displayZone('', 'UTC'))}` : ''}</span>
              {a.conditions.map((c, i) => <div key={i}>{i > 0 ? 'and ' : ''}{conditionText(c)}</div>)}
              {a.note && <div className="cw-dim">{a.note}</div>}
            </div>
            <IconBtn icon={a.active ? 'pause' : 'play'} size={13} label={a.active ? 'Pause' : 'Watch again'} onClick={() => act(updateAlert(a.id, { active: !a.active }))} />
            <IconBtn icon="gear" size={13} label="Edit" onClick={() => session.set({ dialog: { k: 'alert', market: a.market, price: null, id: a.id } })} />
            <IconBtn icon="trash" size={13} label="Delete" onClick={() => act(deleteAlert(a.id))} />
          </div>
        ))}
        {log.length > 0 && <h4 className="cw-h4">Fired</h4>}
        {log.map((l) => (
          <div key={l.id} className="cw-alert" onClick={() => openMarket(l.market)}>
            <div><b>{l.market}</b> <span className="cw-dim">{fmtStamp(l.ts, displayZone('', 'UTC'))}</span><div>{l.message}</div></div>
          </div>
        ))}
      </div>
    </div>
  )
}

// ------------------------------------------------------------------ notes

export function NotesPanel() {
  const id = useMarketId()
  const notes = useStore(workspace, (s) => s.notes[id])
  const interval = useStore(workspace, (s) => s.layout.cells[s.layout.active].interval)
  const [text, setText] = useState('')
  const put = (list: NonNullable<typeof notes>) => workspace.set((s) => {
    const next = { ...s.notes, [id]: list }
    if (list.length === 0) delete next[id]
    return { notes: next }
  })
  const add = () => {
    if (!text.trim()) return
    const bars = activeEngine()?.bars
    const last = bars?.[bars.length - 1]
    // during a replay the note belongs to the time on screen
    const ts = session.get().replay?.id === id && last ? last.t : Date.now()
    put([{ id: uid(), ts, price: last?.c ?? null, interval, text: text.trim() }, ...(notes ?? [])])
    setText('')
  }
  return (
    <div className="cw-panel">
      <Head title={`Notes · ${id}`} />
      <form className="cw-note-new" onSubmit={(e) => { e.preventDefault(); add() }}>
        <textarea className="trade-input" rows={3} value={text} placeholder="What you see in this market" onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) add() }} />
        <button type="submit" className="run-btn" disabled={!text.trim()}>Keep note</button>
      </form>
      <div className="cw-scroll">
        {(notes ?? []).map((n) => (
          <div key={n.id} className="cw-alert">
            <div onClick={() => session.set({ focus: { t: n.ts } })} title="Show this time on the chart">
              <span className="cw-dim">{fmtStamp(n.ts, displayZone('', 'UTC'))} · {n.interval}{n.price !== null ? ` · ${n.price}` : ''}</span>
              <div className="cw-note-text">{n.text}</div>
            </div>
            <IconBtn icon="trash" size={13} label="Delete note" onClick={() => put((notes ?? []).filter((x) => x.id !== n.id))} />
          </div>
        ))}
        {!notes?.length && <div className="empty">Notes stay with the market, with the time and price they were written at.</div>}
      </div>
    </div>
  )
}

// ------------------------------------------------------------------- news

export function NewsPanel() {
  const id = useMarketId()
  const [got, setGot] = useState<{ id: string; items: MarketNews[]; error: string | null } | null>(null)
  useEffect(() => {
    let live = true
    const load = () => void fetchNews(id).then(
      (items) => live && setGot({ id, items, error: null }),
      (e) => live && setGot((g) => ({ id, items: g?.id === id ? g.items : [], error: errText(e) })),
    )
    load()
    const timer = setInterval(load, 300_000)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [id])
  const now = got?.id === id ? got : null
  return (
    <div className="cw-panel">
      <Head title={`News · ${id}`} />
      <div className="cw-scroll">
        {now?.items.map((n) => (
          <a key={n.link} className="cw-news" href={n.link} target="_blank" rel="noopener noreferrer">
            {n.title}
            <span className="cw-dim">{n.publisher}{n.publisher && n.ts ? ' · ' : ''}{n.ts ? timeAgo(n.ts) : ''}</span>
          </a>
        ))}
        {!now?.items.length && <div className="empty">{!now ? 'Loading…' : now.error ? `The news did not load: ${now.error}` : 'No news of this market.'}</div>}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- objects

export function ObjectsPanel() {
  const active = useStore(workspace, (s) => s.layout.active)
  const conf = useStore(workspace, (s) => s.layout.cells[s.layout.active])
  const drawings = useStore(workspace, (s) => s.drawings[conf.id])
  const selected = useStore(session, (s) => s.selected)
  const engine = useEngine(active, 1000)
  const m = engine && engine.bars.length ? engine.mapper() : null
  return (
    <div className="cw-panel">
      <Head title={`Objects · ${conf.id}`} />
      <div className="cw-scroll">
        <h4 className="cw-h4">Indicators</h4>
        {conf.indicators.map((c) => (
          <div key={c.uid} className={`cw-obj${c.hidden ? ' off' : ''}`} onDoubleClick={() => session.set({ dialog: { k: 'indicator', cell: active, uid: c.uid } })}>
            <span className="cw-ell">{indicatorTitle(c, indicatorDef(c.kind))}</span>
            <IconBtn icon={c.hidden ? 'eyeoff' : 'eye'} size={13} label={c.hidden ? 'Show' : 'Hide'} onClick={() => patchIndicator(active, c.uid, { hidden: !c.hidden })} />
            <IconBtn icon="gear" size={13} label="Settings" onClick={() => session.set({ dialog: { k: 'indicator', cell: active, uid: c.uid } })} />
            <IconBtn icon="trash" size={13} label="Remove" onClick={() => removeIndicator(active, c.uid)} />
          </div>
        ))}
        <h4 className="cw-h4">Drawings</h4>
        {/* the newest is on top, as on the chart */}
        {[...(drawings ?? [])].reverse().map((d) => (
          <div key={d.id} className={`cw-obj${d.hidden ? ' off' : ''}${d.id === selected ? ' on' : ''}`}
            onClick={() => session.set({ selected: d.id, focus: { t: d.points[0].t } })}
            onDoubleClick={() => session.set({ dialog: { k: 'drawing', market: conf.id, id: d.id } })}>
            <span className="cw-ell">{m ? drawingTitle(d, m) : (toolOf(d.kind)?.label ?? d.kind)}</span>
            <IconBtn icon={d.locked ? 'lock' : 'unlock'} size={13} label={d.locked ? 'Unlock' : 'Lock'} onClick={(e) => { e.stopPropagation(); changeDrawing(conf.id, { ...d, locked: !d.locked }) }} />
            <IconBtn icon={d.hidden ? 'eyeoff' : 'eye'} size={13} label={d.hidden ? 'Show' : 'Hide'} onClick={(e) => { e.stopPropagation(); changeDrawing(conf.id, { ...d, hidden: !d.hidden }) }} />
            <IconBtn icon="trash" size={13} label="Remove" onClick={(e) => { e.stopPropagation(); removeDrawing(conf.id, d.id) }} />
          </div>
        ))}
        {!drawings?.length && <div className="empty">No drawings on this market.</div>}
        {!!drawings?.length && <button type="button" className="analyze-link cw-pad" onClick={() => setDrawings(conf.id, drawingsOf(conf.id).map((d) => ({ ...d, hidden: !drawings.every((x) => x.hidden) })))}>{drawings.every((x) => x.hidden) ? 'Show all' : 'Hide all'}</button>}
      </div>
    </div>
  )
}
