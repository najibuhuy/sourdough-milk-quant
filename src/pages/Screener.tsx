import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { BOARDS, type HeatBoard } from '../chart/boards'
import { INTERVALS, intervalName } from '../chart/interval'
import { fmtDec } from '../chart/util'
import { listIds, pullWorkspace, toast, watchMarket, workspace } from '../chart/workspace'
import { Toast } from '../components/chart/Toast'
import { errText, IconBtn, pctClass } from '../components/chart/ui'
import { priceDecimals } from '../components/chart/Watchlist'
import { getJson } from '../lib/api'
import { useStore } from '../lib/tinyStore'
import '../components/chart/workspace.css'

interface Row {
  id: string
  error?: string
  last: number
  change_pct: number | null
  rsi: number | null
  macd_hist: number | null
  macd_cross: string | number | null
  ema_trend: string | number | null
  rvol: number | null
  bb_pos: number | null
  score: number | null
  rating: number | null
}

const RATING = ['Strong sell', 'Sell', 'Neutral', 'Buy', 'Strong buy']
const API = import.meta.env.VITE_API_URL ?? ''

const FILTERS: { key: string; label: string; on: (r: Row) => boolean }[] = [
  { key: 'oversold', label: 'RSI below 30', on: (r) => r.rsi !== null && r.rsi < 30 },
  { key: 'overbought', label: 'RSI above 70', on: (r) => r.rsi !== null && r.rsi > 70 },
  { key: 'busy', label: 'Volume twice the usual', on: (r) => r.rvol !== null && r.rvol >= 2 },
  { key: 'upper', label: 'Above the upper band', on: (r) => r.bb_pos !== null && r.bb_pos >= 1 },
  { key: 'lower', label: 'Below the lower band', on: (r) => r.bb_pos !== null && r.bb_pos <= 0 },
  { key: 'buy', label: 'Rated buy', on: (r) => (r.rating ?? 0) > 0 },
  { key: 'sell', label: 'Rated sell', on: (r) => (r.rating ?? 0) < 0 },
]

/** The upstream says a side by sign or by word. */
const sign = (v: string | number | null): number =>
  typeof v === 'number' ? Math.sign(v) : v === 'up' || v === 'bull' || v === 'golden' ? 1 : v === 'down' || v === 'bear' || v === 'dead' ? -1 : 0

type Key = 'id' | 'last' | 'change_pct' | 'rsi' | 'macd_hist' | 'rvol' | 'bb_pos' | 'rating' | 'ema_trend'
const COLS: { key: Key; label: string; tip?: string }[] = [
  { key: 'id', label: 'Market' }, { key: 'last', label: 'Last' }, { key: 'change_pct', label: 'Change', tip: 'The newest candle against the one before' },
  { key: 'rsi', label: 'RSI 14' }, { key: 'macd_hist', label: 'MACD', tip: 'Histogram; an arrow marks a crossing on the newest candles' },
  { key: 'ema_trend', label: 'Averages', tip: 'How the moving averages are ordered' }, { key: 'rvol', label: 'Rel. volume', tip: 'Against the average of the 20 candles before' },
  { key: 'bb_pos', label: 'In the bands', tip: 'Where the price is between the Bollinger bands: 0 the lower, 100 the upper' }, { key: 'rating', label: 'Rating', tip: 'All of these together' },
]

export function Screener() {
  const lists = useStore(workspace, (s) => s.lists.lists)
  const [from, setFrom] = useState(() => `list:${workspace.get().lists.active}`)
  const [interval, setIv] = useState('1d')
  const [rows, setRows] = useState<Row[]>([])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [on, setOn] = useState<string[]>([])
  const [text, setText] = useState('')
  const [sort, setSort] = useState<{ by: Key; down: boolean }>({ by: 'rating', down: true })
  const [auto, setAuto] = useState(false)
  const navigate = useNavigate()

  const run = useCallback(async () => {
    setBusy(true)
    setErr(null)
    try {
      const [kind, key] = [from.slice(0, from.indexOf(':')), from.slice(from.indexOf(':') + 1)]
      const ids = kind === 'list'
        ? listIds(workspace.get().lists.lists.find((l) => l.id === key) ?? { id: '', name: '', sections: [] })
        : (await getJson<HeatBoard>(`/api/heatmap?board=${key}`)).items.map((i) => i.id)
      if (ids.length === 0) throw new Error('There are no markets in this list')
      const res = await fetch(`${API}/api/screener`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: ids.slice(0, 200), interval }),
      })
      const data = (await res.json().catch(() => ({}))) as { rows?: Row[]; error?: string }
      if (!res.ok || !data.rows) throw new Error(data.error ?? `the screener answered ${res.status}`)
      setRows(data.rows)
    } catch (e) {
      setErr(errText(e))
    }
    setBusy(false)
  }, [from, interval])
  useEffect(() => void pullWorkspace(), [])
  useEffect(() => {
    setRows([])
    void run()
  }, [run])
  useEffect(() => {
    if (!auto) return
    const t = setInterval(() => void run(), 60_000)
    return () => clearInterval(t)
  }, [auto, run])

  const good = rows.filter((r) => !r.error)
  const bad = rows.filter((r) => r.error)
  const shown = useMemo(() => {
    const word = text.trim().toUpperCase()
    const val = (r: Row) => (sort.by === 'id' ? r.id : sort.by === 'ema_trend' ? sign(r.ema_trend) : (r[sort.by] ?? -Infinity))
    return rows
      .filter((r) => !r.error && r.id.includes(word) && FILTERS.every((f) => !on.includes(f.key) || f.on(r)))
      .sort((a, b) => {
        const [x, y] = [val(a), val(b)]
        const c = x < y ? -1 : x > y ? 1 : 0
        return c !== 0 ? (sort.down ? -c : c) : (b.score ?? 0) - (a.score ?? 0)
      })
  }, [rows, text, on, sort])

  const num = (v: number | null, d = 1) => (v === null ? '—' : v.toFixed(d))
  return (
    <div className="cw-page">
      <h1 className="page-title">Screener</h1>
      <div className="cw-row wrap cw-filters">
        <select className="trade-input" aria-label="Markets" value={from} onChange={(e) => setFrom(e.target.value)}>
          <optgroup label="Watchlists">{lists.map((l) => <option key={l.id} value={`list:${l.id}`}>{l.name}</option>)}</optgroup>
          <optgroup label="Boards">{BOARDS.map((b) => <option key={b.key} value={`board:${b.key}`}>{b.label}</option>)}</optgroup>
        </select>
        <select className="trade-input" aria-label="Interval" value={interval} onChange={(e) => setIv(e.target.value)}>
          {INTERVALS.map((iv) => <option key={iv} value={iv}>{intervalName(iv)}</option>)}
        </select>
        <button type="button" className="run-btn" disabled={busy} onClick={() => void run()}>{busy ? 'Reading…' : 'Refresh'}</button>
        <label className="cw-check"><input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> every minute</label>
        <input className="trade-input" placeholder="Filter by symbol" value={text} onChange={(e) => setText(e.target.value)} />
        <button type="button" className="run-btn ghost" disabled={shown.length === 0} onClick={() => { shown.forEach((r) => watchMarket(r.id)); toast(`${shown.length} markets put on the watchlist`) }}>Watch these {shown.length}</button>
      </div>
      <div className="cw-chips">
        {FILTERS.map((f) => (
          <button key={f.key} type="button" className={on.includes(f.key) ? 'on' : ''} onClick={() => setOn(on.includes(f.key) ? on.filter((k) => k !== f.key) : [...on, f.key])}>{f.label} <span className="cw-dim">{good.filter(f.on).length}</span></button>
        ))}
      </div>
      {err && <div className="cw-err cw-pad">{err}</div>}
      <div className="card cw-tall">
        <table className="table cw-table">
          <thead>
            <tr>
              {COLS.map((c) => (
                <th key={c.key} className={c.key === 'id' ? '' : 'num'} title={c.tip} aria-sort={sort.by === c.key ? (sort.down ? 'descending' : 'ascending') : undefined}>
                  <button type="button" onClick={() => setSort({ by: c.key, down: sort.by === c.key ? !sort.down : c.key !== 'id' })}>{c.label}{sort.by === c.key ? (sort.down ? ' ↓' : ' ↑') : ''}</button>
                </th>
              ))}
              <th />
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id} className="clickable-row" onClick={() => navigate(`/chart?id=${encodeURIComponent(r.id)}&interval=${interval}`)}>
                <td><b>{r.id.slice(r.id.indexOf(':') + 1)}</b> <span className="cw-dim">{r.id.slice(0, r.id.indexOf(':'))}</span></td>
                <td className="num">{fmtDec(r.last, priceDecimals(r.last))}</td>
                <td className={`num ${pctClass(r.change_pct)}`}>{r.change_pct === null ? '—' : `${r.change_pct >= 0 ? '+' : ''}${r.change_pct.toFixed(2)}%`}</td>
                <td className="num">{num(r.rsi)}</td>
                <td className={`num ${pctClass(r.macd_hist)}`}>{sign(r.macd_cross) > 0 ? '↑ ' : sign(r.macd_cross) < 0 ? '↓ ' : ''}{r.macd_hist === null ? '—' : Number(r.macd_hist.toPrecision(3))}</td>
                <td className={`num ${pctClass(sign(r.ema_trend))}`}>{['falling', 'mixed', 'rising'][sign(r.ema_trend) + 1]}</td>
                <td className="num">{r.rvol === null ? '—' : `${r.rvol.toFixed(2)}×`}</td>
                <td className="num">{r.bb_pos === null ? '—' : Math.round(r.bb_pos * 100)}</td>
                <td className={`num ${pctClass(r.rating)}`}>{r.rating === null ? '—' : RATING[r.rating + 2]}</td>
                <td className="num"><IconBtn icon="star" size={13} label="Add to the watchlist" onClick={(e) => { e.stopPropagation(); watchMarket(r.id); toast(`${r.id} is on the watchlist`) }} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        {shown.length === 0 && !err && <div className="empty">{busy ? 'Reading the candles of every market in the list…' : 'No market passes these filters.'}</div>}
      </div>
      <Toast />
      {bad.length > 0 && <p className="pair-note" title={bad.map((r) => `${r.id}: ${r.error}`).join('\n')}>{bad.length} could not be read: {bad.slice(0, 6).map((r) => r.id).join(', ')}{bad.length > 6 ? '…' : ''}</p>}
    </div>
  )
}
