import { useMemo, useRef, useState } from 'react'
import { useEngine } from '../../chart/bench'
import { fmtStamp } from '../../chart/time'
import { clamp, download, fmtDec, fmtShort } from '../../chart/util'
import { displayZone, patchSettings, session, workspace } from '../../chart/workspace'
import type { StrategyReport, StrategyTrade } from '../../pine/types'
import { useStore } from '../../lib/tinyStore'
import { IconBtn, pctClass } from './ui'

const money = (v: number) => (Number.isFinite(v) ? `${v < 0 ? '−' : ''}${fmtDec(Math.abs(v), 2)}` : '—')
const signed = (v: number) => (v > 0 ? `+${money(v)}` : money(v))
const pct = (v: number) => (Number.isFinite(v) ? `${v > 0 ? '+' : ''}${v.toFixed(2)}%` : '—')
const ratio = (v: number) => (v === Infinity ? '∞' : Number.isFinite(v) ? v.toFixed(2) : '—')
const day = (ms: number | null) => (ms === null ? '' : new Date(ms).toISOString().slice(0, 10))

/** The strategy tester: what the strategy on the active chart would have
 *  done with its orders filled as Pine's broker emulator fills them. */
export function StrategyPanel() {
  const active = useStore(workspace, (s) => s.layout.active)
  const conf = useStore(workspace, (s) => s.layout.cells[s.layout.active])
  const h = useStore(workspace, (s) => s.settings.bottomH)
  const tz = useStore(workspace, (s) => s.settings.tz)
  const from = useStore(session, (s) => s.btFrom)
  const to = useStore(session, (s) => s.btTo)
  const engine = useEngine(active, 400)
  const [pick, setPick] = useState<string | null>(null)
  const [tab, setTab] = useState<'sum' | 'trades'>('sum')

  const all = engine?.computed.filter((x) => x.def?.script?.kind === 'strategy') ?? []
  const x = all.find((c) => c.conf.uid === pick) ?? all[0]
  const r = x?.res?.strategy
  const zone = displayZone(tz, 'UTC')

  const resize = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = e.currentTarget
    const y = e.clientY
    el.setPointerCapture(e.pointerId)
    const move = (ev: PointerEvent) => patchSettings({ bottomH: clamp(h + y - ev.clientY, 140, window.innerHeight * 0.7) })
    const up = () => {
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
  }
  const csv = () => {
    if (!r) return
    const iso = (t: number) => (t ? new Date(t).toISOString() : '')
    const rows = [...r.trades, ...r.open].map((t) => [t.side > 0 ? 'long' : 'short', iso(t.entryTime), t.entryPrice, t.entryId, t.exitBar < 0 ? '' : iso(t.exitTime), t.exitBar < 0 ? '' : t.exitPrice, t.exitId, t.qty, t.profit, t.profitPct, t.commission].map((v) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v)).join(','))
    download(`trades_${conf.id.replace(/\W/g, '_')}_${conf.interval}.csv`, new Blob([`side,entry_time,entry_price,entry_id,exit_time,exit_price,exit_id,qty,profit,profit_pct,commission\n${rows.join('\n')}\n`], { type: 'text/csv' }))
  }
  return (
    <section className="cw-bottom" style={{ height: h }} aria-label="Strategy tester">
      <div className="cw-bottom-grip" onPointerDown={resize} />
      <div className="cw-panel-head">
        <b>Strategy tester</b>
        {all.length > 1 ? (
          <select className="trade-input" aria-label="Strategy" value={x?.conf.uid} onChange={(e) => setPick(e.target.value)}>
            {all.map((s) => <option key={s.conf.uid} value={s.conf.uid}>{s.def?.name}</option>)}
          </select>
        ) : <span className="cw-dim">{x?.def?.name}</span>}
        {x && <IconBtn icon="gear" size={14} label="Strategy settings" onClick={() => session.set({ dialog: { k: 'indicator', cell: active, uid: x.conf.uid } })} />}
        <span className="cw-tabs inline">
          <button type="button" className={tab === 'sum' ? 'on' : ''} onClick={() => setTab('sum')}>Summary</button>
          <button type="button" className={tab === 'trades' ? 'on' : ''} onClick={() => setTab('trades')}>Trades {r ? r.totalTrades : ''}</button>
        </span>
        <span className="cw-grow" />
        <label className="cw-check">From <input type="date" className="trade-input" value={day(from)} onChange={(e) => session.set({ btFrom: e.target.value ? Date.parse(e.target.value) : null })} /></label>
        <label className="cw-check">to <input type="date" className="trade-input" value={day(to)} onChange={(e) => session.set({ btTo: e.target.value ? Date.parse(e.target.value) + 86_399_999 : null })} /></label>
        <IconBtn icon="download" size={14} label="Export the trades as CSV" disabled={!r} onClick={csv} />
        <IconBtn icon="x" size={14} label="Close" onClick={() => session.set({ bottom: null })} />
      </div>
      {!x ? (
        <div className="empty cw-pad">
          No strategy on this chart. <button type="button" className="analyze-link" onClick={() => session.set({ dialog: { k: 'indicators' } })}>Add one</button>
        </div>
      ) : x.error ? <div className="cw-err cw-pad">{x.error}</div> : !r ? <div className="empty cw-pad">Working…</div> : tab === 'sum' ? <Summary r={r} times={engine?.bars.map((b) => b.t) ?? []} zone={zone} /> : <Trades r={r} zone={zone} />}
    </section>
  )
}

function Summary({ r, times, zone }: { r: StrategyReport; times: number[]; zone: string }) {
  const cur = r.settings.currency && r.settings.currency !== 'NONE' ? ` ${r.settings.currency}` : ''
  const cells: [string, React.ReactNode, string?][] = [
    ['Net profit', <span className={pctClass(r.netProfit)}>{signed(r.netProfit)}{cur} ({pct(r.netProfitPct)})</span>],
    ['Buy and hold', <span className={pctClass(r.buyHoldPct)}>{pct(r.buyHoldPct)}</span>],
    ['Largest drawdown', `${money(r.maxDrawdown)} (${r.maxDrawdownPct.toFixed(2)}%)`],
    ['Trades', `${r.totalTrades}${r.open.length ? ` + ${r.open.length} open` : ''}`],
    ['Won', Number.isFinite(r.winRate) ? `${r.winRate.toFixed(1)}% (${r.wins} of ${r.totalTrades})` : '—'],
    ['Profit factor', ratio(r.profitFactor), 'What was won for each unit lost'],
    ['Average trade', signed(r.avgTrade)],
    ['Average win / loss', `${money(r.avgWin)} / ${money(r.avgLoss)}`],
    ['Best / worst', `${money(r.largestWin)} / ${money(r.largestLoss)}`],
    ['Candles a trade', Number.isFinite(r.avgBars) ? r.avgBars.toFixed(1) : '—'],
    ['Sharpe', ratio(r.sharpe), 'From each candle’s return, for a year'],
    ['Sortino', ratio(r.sortino)],
    ['Commission', money(r.commissionPaid)],
    ['Started with', `${money(r.settings.initialCapital)}${cur}`],
  ]
  return (
    <div className="cw-sum">
      <div className="cw-stats">
        {cells.map(([k, v, tip]) => <div key={k} title={tip}><span>{k}</span><b>{v}</b></div>)}
      </div>
      <div className="cw-curves">
        <Curve title="Equity" values={r.equity} times={times} zone={zone} base={r.settings.initialCapital} color="var(--accent)" fmt={money} />
        <Curve title="Drawdown" values={r.drawdown} times={times} zone={zone} base={0} color="var(--down)" fmt={money} small />
      </div>
    </div>
  )
}

/** One line over the chart's candles, with a readout under the pointer. */
export function Curve({ title, values, times, zone, base, color, fmt, small }: {
  title: string; values: number[]; times: number[]; zone: string; base: number; color: string; fmt: (v: number) => string; small?: boolean
}) {
  const box = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState<number | null>(null)
  const { path, area, lo, hi, step } = useMemo(() => {
    // as many points as can be told apart; each keeps its stretch's extreme
    const step = Math.max(1, Math.ceil(values.length / 800))
    let lo = base
    let hi = base
    const pts: [number, number][] = []
    for (let i = 0; i < values.length; i += step) {
      let v = values[i]
      for (let k = i; k < Math.min(i + step, values.length); k++) {
        if (Number.isFinite(values[k]) && Math.abs(values[k] - base) > Math.abs(v - base)) v = values[k]
      }
      if (!Number.isFinite(v)) continue
      lo = Math.min(lo, v)
      hi = Math.max(hi, v)
      pts.push([i, v])
    }
    const n = Math.max(1, values.length - 1)
    const span = hi - lo || 1
    const xy = pts.map(([i, v]) => `${((i / n) * 1000).toFixed(1)},${(100 - ((v - lo) / span) * 100).toFixed(2)}`)
    const y0 = 100 - ((base - lo) / span) * 100
    return { path: xy.join(' '), area: `0,${y0} ${xy.join(' ')} ${pts.length ? ((pts[pts.length - 1][0] / n) * 1000).toFixed(1) : 0},${y0}`, lo, hi, step }
  }, [values, base])
  if (values.length < 2) return null
  const y = (v: number) => 100 - ((v - lo) / (hi - lo || 1)) * 100
  const v = at === null ? null : values[at]
  return (
    <figure className={`cw-curve-box${small ? ' small' : ''}`}>
      <figcaption>
        {title} <span className="cw-dim">{at !== null && times[at] ? `${fmtStamp(times[at], zone)}  ` : 'now '}</span>
        <b className="num">{fmt(v ?? values[values.length - 1])}</b>
      </figcaption>
      <div
        ref={box} className="cw-curve-plot"
        onPointerMove={(e) => {
          const r = box.current?.getBoundingClientRect()
          if (r) setAt(clamp(Math.round(((e.clientX - r.left) / r.width) * (values.length - 1)), 0, values.length - 1))
        }}
        onPointerLeave={() => setAt(null)}
        onClick={() => at !== null && times[at] && session.set({ focus: { t: times[at] } })}
      >
        <svg viewBox="0 0 1000 100" preserveAspectRatio="none" role="img" aria-label={`${title}, from ${fmt(lo)} to ${fmt(hi)}`} data-step={step}>
          <polygon points={area} fill={color} opacity=".14" />
          <line x1="0" x2="1000" y1={y(base)} y2={y(base)} stroke="var(--baseline)" vectorEffect="non-scaling-stroke" />
          <polyline points={path} fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
          {at !== null && <line x1={(at / (values.length - 1)) * 1000} x2={(at / (values.length - 1)) * 1000} y1="0" y2="100" stroke="var(--text-muted)" vectorEffect="non-scaling-stroke" strokeDasharray="3 3" />}
        </svg>
        <span className="cw-curve-hi num">{fmtShort(hi)}</span>
        <span className="cw-curve-lo num">{fmtShort(lo)}</span>
      </div>
    </figure>
  )
}

function Trades({ r, zone }: { r: StrategyReport; zone: string }) {
  const [shown, setShown] = useState(200)
  // newest first, those still open on top
  const list: [StrategyTrade, number][] = [...r.trades, ...r.open].map((t, i): [StrategyTrade, number] => [t, i + 1]).reverse()
  if (list.length === 0) return <div className="empty cw-pad">It placed no trades over these candles.</div>
  return (
    <div className="cw-scroll">
      <table className="table cw-table">
        <thead>
          <tr><th>#</th><th>Side</th><th>In</th><th className="num">Price</th><th>Out</th><th className="num">Price</th><th className="num">Size</th><th className="num">Profit</th><th className="num">%</th><th className="num">Best</th><th className="num">Worst</th></tr>
        </thead>
        <tbody>
          {list.slice(0, shown).map(([t, n]) => {
            const open = t.exitBar < 0
            return (
              <tr key={n} className="clickable-row" title="Show on the chart" onClick={() => session.set({ focus: { t: t.entryTime } })}>
                <td className="num">{n}</td>
                <td>{t.side > 0 ? 'Long' : 'Short'}</td>
                <td>{fmtStamp(t.entryTime, zone)} <span className="cw-dim">{t.entryId}</span></td>
                <td className="num">{fmtDec(t.entryPrice, 2)}</td>
                <td>{open ? <span className="cw-dim">open</span> : <>{fmtStamp(t.exitTime, zone)} <span className="cw-dim">{t.exitId}</span></>}</td>
                <td className="num">{open ? '' : fmtDec(t.exitPrice, 2)}</td>
                <td className="num">{Number(t.qty.toPrecision(6))}</td>
                <td className={`num ${pctClass(t.profit)}`}>{signed(t.profit)}</td>
                <td className={`num ${pctClass(t.profitPct)}`}>{pct(t.profitPct)}</td>
                <td className="num">{money(t.runup)}</td>
                <td className="num">{money(-Math.abs(t.drawdown))}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {list.length > shown && <button type="button" className="analyze-link cw-pad" onClick={() => setShown(shown + 500)}>Show more ({list.length - shown})</button>}
    </div>
  )
}
