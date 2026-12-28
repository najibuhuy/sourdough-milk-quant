import { useEffect, useMemo, useState } from 'react'
import { niceTicks } from '../chart/engine'
import { fmtDec, fmtShort } from '../chart/util'
import { errText } from '../components/chart/ui'
import { getJson } from '../lib/api'
import '../components/chart.css'
import '../components/chart/workspace.css'

interface Gex {
  currency: string
  spot: number
  ts: number
  strikes: { strike: number; call_gex: number; put_gex: number; net_gex: number; call_oi: number; put_oi: number }[]
  call_wall: number | null
  put_wall: number | null
  zero_gamma: number | null
  total: number
}

/** Gamma exposure by strike of Deribit's Bitcoin and Ether options: where
 *  dealers' hedging would damp a move, and where it would feed it. */
export function Options() {
  const [cur, setCur] = useState('BTC')
  const [d, setD] = useState<Gex | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [span, setSpan] = useState(0.25)
  const [hover, setHover] = useState<number | null>(null)
  const [table, setTable] = useState(false)
  useEffect(() => {
    let on = true
    setD(null)
    const load = () => getJson<Gex>(`/api/market/gex?currency=${cur}`).then((g) => { if (on) { setD(g); setErr(null) } }).catch((e) => on && setErr(errText(e)))
    void load()
    const t = setInterval(load, 120_000)
    return () => {
      on = false
      clearInterval(t)
    }
  }, [cur])

  const rows = useMemo(() => {
    if (!d) return []
    const near = d.strikes.filter((s) => Math.abs(s.strike / d.spot - 1) <= span)
    if (near.length <= 60) return near
    // neighbours are joined when there are more strikes than room
    const n = Math.ceil(near.length / 60)
    const out: Gex['strikes'] = []
    for (let i = 0; i < near.length; i += n) {
      const g = near.slice(i, i + n)
      const sum = (k: keyof Gex['strikes'][number]) => g.reduce((s, x) => s + x[k], 0)
      out.push({ strike: g[Math.floor(g.length / 2)].strike, call_gex: sum('call_gex'), put_gex: sum('put_gex'), net_gex: sum('net_gex'), call_oi: sum('call_oi'), put_oi: sum('put_oi') })
    }
    return out
  }, [d, span])
  const [W, H, L, B] = [1000, 340, 56, 26]
  const most = Math.max(1, ...rows.map((r) => Math.abs(r.net_gex)))
  const bw = (W - L) / Math.max(1, rows.length)
  const mid = (H - B) / 2
  const y = (v: number) => mid - (v / most) * (mid - 12)
  const xOf = (strike: number) => {
    // between the two strikes around it
    const i = rows.findIndex((r) => r.strike >= strike)
    if (i < 0) return null
    if (i === 0) return rows[0].strike === strike ? L + bw / 2 : null
    const f = (strike - rows[i - 1].strike) / (rows[i].strike - rows[i - 1].strike)
    return L + (i - 1 + f + 0.5) * bw
  }
  const h = hover === null ? null : rows[hover]
  const marks: [string, number | null, number][] = d ? [['Spot', d.spot, 12], ['Zero gamma', d.zero_gamma, 26]] : []
  const each = Math.max(1, Math.ceil(rows.length / 12))

  return (
    <div className="cw-page">
      <h1 className="page-title">Options · gamma exposure</h1>
      <p className="page-sub">What dealers would trade to stay hedged for a 1% move, by strike. Above zero their hedging damps the move, below zero it feeds it. Assumes they are long calls and short puts.</p>
      <div className="cw-row wrap cw-filters">
        <span className="seg">{['BTC', 'ETH'].map((c) => <button key={c} className={c === cur ? 'active' : ''} onClick={() => setCur(c)}>{c}</button>)}</span>
        <select className="trade-input" aria-label="Strikes" value={span} onChange={(e) => setSpan(Number(e.target.value))}>
          <option value={0.1}>Within 10% of spot</option><option value={0.25}>Within 25%</option><option value={0.5}>Within 50%</option><option value={9}>All strikes</option>
        </select>
        <button type="button" className="run-btn ghost" onClick={() => setTable(!table)}>{table ? 'Show the chart' : 'Show a table'}</button>
      </div>
      {err && <div className="cw-err cw-pad">{err}</div>}
      {!d && !err && <div className="empty">Reading the option chain…</div>}
      {d && (
        <>
          <div className="cw-stats card">
            {([['Spot', fmtDec(d.spot, 0)], ['In all', `${d.total < 0 ? '−' : ''}$${fmtShort(Math.abs(d.total))}`], ['Call wall', d.call_wall === null ? '—' : fmtDec(d.call_wall, 0)], ['Put wall', d.put_wall === null ? '—' : fmtDec(d.put_wall, 0)], ['Zero gamma', d.zero_gamma === null ? '—' : fmtDec(d.zero_gamma, 0)]] as const).map(([k, v]) => <div key={k}><span>{k}</span><b>{v}</b></div>)}
          </div>
          {table ? (
            <div className="card cw-tall">
              <table className="table cw-table">
                <thead><tr><th className="num">Strike</th><th className="num">Net</th><th className="num">Calls</th><th className="num">Puts</th><th className="num">Call interest</th><th className="num">Put interest</th></tr></thead>
                <tbody>{rows.map((r) => <tr key={r.strike}><td className="num">{fmtDec(r.strike, 0)}</td><td className="num">{fmtShort(r.net_gex)}</td><td className="num">{fmtShort(r.call_gex)}</td><td className="num">{fmtShort(r.put_gex)}</td><td className="num">{fmtShort(r.call_oi)}</td><td className="num">{fmtShort(r.put_oi)}</td></tr>)}</tbody>
              </table>
            </div>
          ) : (
            <div className="card cw-gex">
              <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Net gamma exposure by strike" onPointerLeave={() => setHover(null)} onPointerMove={(e) => {
                const r = e.currentTarget.getBoundingClientRect()
                const i = Math.floor((((e.clientX - r.left) / r.width) * W - L) / bw)
                setHover(i >= 0 && i < rows.length ? i : null)
              }}>
                {niceTicks(-most, most, 5).map((v) => (
                  <g key={v}><line x1={L} x2={W} y1={y(v)} y2={y(v)} stroke={v === 0 ? 'var(--baseline)' : 'var(--grid)'} /><text x={L - 6} y={y(v) + 3} textAnchor="end">{v < 0 ? '−' : ''}{fmtShort(Math.abs(v))}</text></g>
                ))}
                {hover !== null && <rect x={L + hover * bw} y="0" width={bw} height={H - B} fill="var(--surface-2)" />}
                {rows.map((r, i) => {
                  const w = Math.min(24, Math.max(1, bw - 2))
                  const [a, b] = [y(Math.max(0, r.net_gex)), y(Math.min(0, r.net_gex))]
                  return <rect key={r.strike} x={L + (i + 0.5) * bw - w / 2} y={a} width={w} height={Math.max(0.5, b - a)} fill={r.net_gex >= 0 ? 'var(--accent)' : 'var(--down)'} />
                })}
                {rows.map((r, i) => (i % each === 0 ? <text key={r.strike} x={L + (i + 0.5) * bw} y={H - 8} textAnchor="middle">{r.strike >= 1000 ? `${Number((r.strike / 1000).toFixed(1))}K` : r.strike}</text> : null))}
                {marks.map(([name, v, ty]) => {
                  const x = v === null ? null : xOf(v)
                  // written away from the other line, where there is room
                  const left = marks.some(([o, w]) => o !== name && w !== null && v !== null && w > v) && x !== null && x > L + 150
                  return x === null ? null : <g key={name}><line x1={x} x2={x} y1="0" y2={H - B} stroke="var(--text-secondary)" strokeWidth="1.5" strokeDasharray="6 4" /><text x={left ? x - 5 : x + 5} y={ty} textAnchor={left ? 'end' : 'start'} className="lit">{name} {fmtDec(v as number, 0)}</text></g>
                })}
              </svg>
              <div className="pair-note cw-gex-read">{h ? `${fmtDec(h.strike, 0)}: net ${fmtShort(h.net_gex)}, calls ${fmtShort(h.call_gex)}, puts ${fmtShort(h.put_gex)} · open interest ${fmtShort(h.call_oi)} calls, ${fmtShort(h.put_oi)} puts` : 'Blue damps a move, red feeds it. In dollars for each 1% the price moves.'}</div>
            </div>
          )}
          <p className="pair-note">Deribit · {new Date(d.ts).toLocaleTimeString()}</p>
        </>
      )}
    </div>
  )
}
