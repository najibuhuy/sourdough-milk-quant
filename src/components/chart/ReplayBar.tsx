import { useState } from 'react'
import { useEngine } from '../../chart/bench'
import {
  backReplay, closePosition, equityAt, paper, paperOrder, paperStats, pnlOf, replayBar, setPaperAccount,
  setPlaying, stepReplay, stopReplay,
} from '../../chart/replay'
import { fmtStamp } from '../../chart/time'
import { fmtDec } from '../../chart/util'
import { displayZone, session, workspace } from '../../chart/workspace'
import { useStore } from '../../lib/tinyStore'
import { Curve } from './StrategyPanel'
import { Drop, IconBtn, NumField, pctClass } from './ui'

const money = (v: number) => fmtDec(v, 2)

/** Replay's controls, and the simulated account that trades on it. */
export function ReplayBar() {
  const r = useStore(session, (s) => s.replay)
  const picking = useStore(session, (s) => s.picking)
  const s = useStore(paper, (p) => p)
  const active = useStore(workspace, (w) => w.layout.active)
  const tz = useStore(workspace, (w) => w.settings.tz)
  useEngine(active) // the price moves with the chart
  const [qty, setQty] = useState(1)
  const [sl, setSl] = useState('')
  const [tp, setTp] = useState('')
  if (!r) {
    return picking ? <div className="cw-replay"><span>Pick the candle to start from.</span><button type="button" className="run-btn ghost" onClick={stopReplay}>Cancel</button></div> : null
  }
  const bar = replayBar()
  const price = bar?.c ?? 0
  const eq = equityAt(s, price)
  const st = paperStats(s)
  const zone = displayZone(tz, 'UTC')
  const level = (t: string) => (t.trim() === '' || !Number.isFinite(Number(t)) ? null : Number(t))
  const order = (side: 1 | -1) => {
    // a percentage from the price when it says so, else the price itself
    const read = (t: string, dir: 1 | -1) => {
      const m = /^([\d.]+)\s*%$/.exec(t.trim())
      return m ? price * (1 + (dir * side * Number(m[1])) / 100) : level(t)
    }
    paperOrder(side, qty, read(sl, -1), read(tp, 1))
  }
  return (
    <div className="cw-replay" role="toolbar" aria-label="Replay">
      <IconBtn icon="prev" label="One candle back (Shift+←)" onClick={backReplay} />
      <IconBtn icon={r.playing ? 'pause' : 'play'} label={r.playing ? 'Pause (Space)' : 'Play (Space)'} onClick={() => setPlaying(!r.playing)} />
      <IconBtn icon="next" label="One candle on (Shift+→)" onClick={() => stepReplay()} />
      <select className="trade-input" aria-label="Speed" value={r.speed} onChange={(e) => (r.playing ? setPlaying(true, Number(e.target.value)) : session.set({ replay: { ...r, speed: Number(e.target.value) } }))}>
        {[0.5, 1, 2, 3, 5, 10, 20].map((v) => <option key={v} value={v}>{v} a second</option>)}
      </select>
      <button type="button" className="cw-tb" onClick={() => { setPlaying(false); session.set({ picking: true }) }}>Start elsewhere</button>
      <span className="num cw-dim">{bar ? fmtStamp(bar.t, zone) : ''}</span>
      <i className="cw-sep" />
      <label className="cw-check">Size <NumField value={qty} min={0} width={72} onChange={setQty} /></label>
      <input className="trade-input cw-lvl" placeholder="Stop: 95 or 2%" aria-label="Stop loss" value={sl} onChange={(e) => setSl(e.target.value)} />
      <input className="trade-input cw-lvl" placeholder="Target or 4%" aria-label="Take profit" value={tp} onChange={(e) => setTp(e.target.value)} />
      <button type="button" className="run-btn buy" onClick={() => order(1)}>Long</button>
      <button type="button" className="run-btn sell" onClick={() => order(-1)}>Short</button>
      {s.positions.length > 0 && (
        <Drop title="Open positions" label={<span className={pctClass(eq - s.balance)}>{s.positions.length} open {eq - s.balance >= 0 ? '+' : ''}{money(eq - s.balance)} ⌄</span>}>
          {() => (
            <div className="cw-pos">
              {s.positions.map((p) => (
                <div key={p.id}>
                  <span>{p.side > 0 ? 'Long' : 'Short'} {p.qty} at {p.entry}</span>
                  <b className={pctClass(pnlOf(p, price))}>{money(pnlOf(p, price))}</b>
                  <button type="button" className="run-btn ghost" onClick={() => closePosition(p.id)}>Close</button>
                </div>
              ))}
              <button type="button" className="analyze-link" onClick={() => s.positions.forEach((p) => closePosition(p.id))}>Close all</button>
            </div>
          )}
        </Drop>
      )}
      <Drop title="Simulated account" label={<>Account {money(eq)} ⌄</>}>
        {() => (
          <div className="cw-account">
            <div className="cw-stats">
              <div><span>Net profit</span><b className={pctClass(st.net)}>{money(st.net)}</b></div>
              <div><span>Trades</span><b>{st.trades}</b></div>
              <div><span>Won</span><b>{Number.isFinite(st.winRate) ? `${st.winRate.toFixed(0)}%` : '—'}</b></div>
              <div><span>Profit factor</span><b>{st.profitFactor === Infinity ? '∞' : Number.isFinite(st.profitFactor) ? st.profitFactor.toFixed(2) : '—'}</b></div>
              <div><span>Largest drawdown</span><b>{st.maxDrawdown.toFixed(2)}%</b></div>
            </div>
            <Curve title="Equity" values={s.equity.map((e) => e.v)} times={s.equity.map((e) => e.t)} zone={zone} base={s.start} color="var(--accent)" fmt={money} small />
            {s.trades.slice(-8).reverse().map((t) => (
              <div key={t.id} className="cw-row"><span className="cw-dim">{fmtStamp(t.exitT, zone)}</span><span>{t.side > 0 ? 'Long' : 'Short'} {t.entry} → {Number(t.exit.toPrecision(8))}</span><span className="cw-dim">{t.reason}</span><b className={pctClass(t.pnl)}>{money(t.pnl)}</b></div>
            ))}
            <div className="cw-row">
              <label className="cw-check">Start with <NumField value={s.start} min={1} width={100} onChange={(v) => setPaperAccount(v, s.fee)} /></label>
              <label className="cw-check">Fee % <NumField value={s.fee} min={0} max={5} width={70} onChange={(v) => paper.set({ fee: v })} /></label>
            </div>
            <p className="pair-note">Simulated. If one candle reaches both the stop and the target, the stop counts.</p>
          </div>
        )}
      </Drop>
      <span className="cw-grow" />
      <button type="button" className="run-btn ghost" onClick={stopReplay}>Leave replay</button>
    </div>
  )
}
