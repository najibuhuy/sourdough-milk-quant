import { useEffect, useMemo, useRef, useState } from 'react'
import { INTERVALS, intervalName } from '../../chart/interval'
import { fmtDec, fmtShort } from '../../chart/util'
import { ask, type Backtest, type Compared, type MonteCarlo, type Optimised, type Param, type Report, type Strategy, type WalkForward } from '../../lab/api'
import { errText, NumField, pctClass } from '../chart/ui'
import { candles, dated, Fan, LineChart, Months, pct, plain, ScoreMap } from './Charts'
import { MarketPicker } from './MarketPicker'

type Kind = 'backtest' | 'optimise' | 'walk_forward' | 'monte_carlo' | 'compare'

const KINDS: { key: Kind; label: string; run: string; about: string }[] = [
  { key: 'backtest', label: 'Backtest', run: 'Run the backtest', about: 'What this strategy would have done over the candles you choose.' },
  { key: 'compare', label: 'Compare all', run: 'Compare them', about: 'Every strategy with its usual settings on the same market.' },
  { key: 'optimise', label: 'Find settings', run: 'Try the settings', about: 'Tries many settings, and says how likely the best one is just luck.' },
  { key: 'walk_forward', label: 'Walk forward', run: 'Walk forward', about: 'Chooses settings on one stretch and trades them on the next, which it has not seen. The fairest test here.' },
  { key: 'monte_carlo', label: 'Monte Carlo', run: 'Simulate', about: 'Shuffles the returns into thousands of other orders, to show how much worse it could have gone.' },
]

const OBJECTIVES: [string, string][] = [
  ['sharpe', 'Return for its risk (Sharpe)'], ['sortino', 'Return for its falls (Sortino)'], ['calmar', 'Return for its worst fall (Calmar)'],
  ['cagr_pct', 'Return a year'],
]

interface Costs {
  fee_pct: number
  sell_tax_pct: number
  slip_pct: number
  lot: number
}

/** Usual costs by exchange, to be set to one's own broker's. */
const USUAL: Record<string, Costs> = {
  IDX: { fee_pct: 0.15, sell_tax_pct: 0.1, slip_pct: 0.1, lot: 100 },
  US: { fee_pct: 0, sell_tax_pct: 0, slip_pct: 0.05, lot: 1 },
  FX: { fee_pct: 0, sell_tax_pct: 0, slip_pct: 0.01, lot: 0 },
  other: { fee_pct: 0.1, sell_tax_pct: 0, slip_pct: 0.05, lot: 0 },
}
const usual = (ids: string[]) => USUAL[ids[0]?.split(':')[0]] ?? USUAL.other

const START = {
  ids: ['IDX:BBCA'], interval: '1d', bars: 1000, strategy: 'sma_cross', params: {} as Record<string, number>,
  cash: 100_000_000, leverage: 1, short: false, stop_pct: 0, target_pct: 0, trail_pct: 0,
  costs: null as Costs | null, objective: 'sharpe', ranges: null as Record<string, [number, number, number]> | null,
  folds: 5, ratio: 3, anchored: false, sims: 2000, block: 20,
}
type Form = typeof START
const KEY = 'quant.lab.backtest'

const saved = (): Form => {
  try {
    return { ...START, ...(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Form>) }
  } catch {
    return START
  }
}

type Answer =
  | { kind: 'backtest'; d: Backtest } | { kind: 'optimise'; d: Optimised } | { kind: 'walk_forward'; d: WalkForward }
  | { kind: 'monte_carlo'; d: MonteCarlo } | { kind: 'compare'; d: Compared }

/** From half to twice a setting, in about eight steps. */
const around = (p: Param, v: number): [number, number, number] => {
  const on = (x: number) => Number(Math.max(p.min, Math.min(p.max, p.min + Math.round((x - p.min) / p.step) * p.step)).toFixed(6))
  const [a, b] = v >= 0 ? [on(v / 2), on(v * 2)] : [on(v * 2), on(v / 2)]
  return [a, b, Number((Math.max(1, Math.ceil((b - a) / 7 / p.step)) * p.step).toFixed(6))]
}

export function BacktestLab({ strategies }: { strategies: Strategy[] }) {
  const [f, setF] = useState(saved)
  const [kind, setKind] = useState<Kind>('backtest')
  const [answer, setAnswer] = useState<Answer | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const turn = useRef(0)
  const set = (p: Partial<Form>) => setF((o) => ({ ...o, ...p }))
  useEffect(() => localStorage.setItem(KEY, JSON.stringify(f)), [f])

  const s = strategies.find((x) => x.id === f.strategy) ?? strategies[0]
  const groups = useMemo(() => [...new Set(strategies.map((x) => x.group))], [strategies])
  const value = (p: Param) => f.params[p.key] ?? p.default
  const costs = f.costs ?? usual(f.ids)
  const about = KINDS.find((k) => k.key === kind)!
  const tries = kind === 'optimise' || kind === 'walk_forward'

  const run = async (k: Kind, change: Partial<Form> = {}) => {
    const q = { ...f, ...change }
    const mine = ++turn.current
    setKind(k)
    setBusy(true)
    setErr(null)
    const some = (v: number) => (v > 0 ? v : null)
    try {
      const { ranges, costs: own, ...rest } = q
      const d = await ask<never>(`backtest/${k}`, {
        ...rest, ...(own ?? usual(q.ids)), stop_pct: some(q.stop_pct), target_pct: some(q.target_pct), trail_pct: some(q.trail_pct), grid: ranges ?? {},
      })
      if (mine === turn.current) setAnswer({ kind: k, d } as Answer)
    } catch (e) {
      if (mine === turn.current) setErr(errText(e))
    }
    if (mine === turn.current) setBusy(false)
  }
  /** Takes settings that were found and tests them. */
  const use = (strategy: string, params: Record<string, number>) => {
    const p = { strategy, params, ranges: null }
    set(p)
    void run('backtest', p)
  }

  return (
    <>
      <section className="card lab-form">
        <MarketPicker ids={f.ids} most={20} onChange={(ids) => set({ ids })} />
        <div className="lab-fields">
          <label>Candles of
            <select className="trade-input" value={f.interval} onChange={(e) => set({ interval: e.target.value })}>
              {INTERVALS.map((iv) => <option key={iv} value={iv}>{intervalName(iv)}</option>)}
            </select>
          </label>
          <label>How many
            <select className="trade-input" value={f.bars} onChange={(e) => set({ bars: Number(e.target.value) })}>
              {[250, 500, 1000, 2000, 3000, 4500].map((n) => <option key={n} value={n}>{n.toLocaleString('en-US')}</option>)}
            </select>
          </label>
          {kind !== 'compare' && (
            <label>Strategy
              <select className="trade-input" value={s.id} onChange={(e) => set({ strategy: e.target.value, params: {}, ranges: null })}>
                {groups.map((g) => (
                  <optgroup key={g} label={g}>
                    {strategies.filter((x) => x.group === g).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                  </optgroup>
                ))}
              </select>
            </label>
          )}
          {kind !== 'compare' && !(tries && f.ranges) && s.params.map((p) => (
            <label key={`${s.id}.${p.key}`}>{p.label}
              <NumField value={value(p)} min={p.min} max={p.max} step={p.step} onChange={(v) => set({ params: { ...f.params, [p.key]: v } })} />
            </label>
          ))}
        </div>
        {kind !== 'compare' && <p className="lab-about">{s.about}{!f.short && /\bshort\b/i.test(s.about) && ' Selling short is off, so it holds nothing at those times.'}</p>}
        {tries && s.params.length > 0 && (
          <div className="lab-fields">
            <label>Best means
              <select className="trade-input" value={f.objective} onChange={(e) => set({ objective: e.target.value })}>
                {OBJECTIVES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
            </label>
            {kind === 'walk_forward' && (
              <>
                <label>Tests<NumField value={f.folds} min={2} max={20} step={1} onChange={(folds) => set({ folds })} /></label>
                <label>Learn over (times a test)<NumField value={f.ratio} min={0.5} max={20} step={0.5} onChange={(ratio) => set({ ratio })} /></label>
              </>
            )}
            <label className="cw-check">
              <input
                type="checkbox" checked={f.ranges !== null}
                onChange={(e) => set({ ranges: e.target.checked ? Object.fromEntries(s.params.slice(0, 2).map((p) => [p.key, around(p, value(p))])) : null })}
              /> choose what to try
            </label>
          </div>
        )}
        {tries && f.ranges && s.params.map((p) => {
          const r = f.ranges?.[p.key]
          const put = (v: [number, number, number] | null) => {
            const { [p.key]: _, ...rest } = f.ranges ?? {}
            set({ ranges: v ? { ...rest, [p.key]: v } : rest })
          }
          return (
            <div key={p.key} className="lab-fields">
              <label className="cw-check"><input type="checkbox" checked={!!r} onChange={(e) => put(e.target.checked ? around(p, value(p)) : null)} /> {p.label}</label>
              {r ? ['from', 'to', 'by'].map((w, i) => (
                <label key={w}>{w}<NumField value={r[i]} min={i === 2 ? p.step / 100 : p.min} max={i === 2 ? undefined : p.max} step={p.step} onChange={(v) => put(r.map((x, k) => (k === i ? v : x)) as [number, number, number])} /></label>
              )) : <label>stays at<NumField value={value(p)} min={p.min} max={p.max} step={p.step} onChange={(v) => set({ params: { ...f.params, [p.key]: v } })} /></label>}
            </div>
          )
        })}
        {kind === 'monte_carlo' && (
          <div className="lab-fields">
            <label>Simulations<NumField value={f.sims} min={100} max={20000} step={100} onChange={(sims) => set({ sims })} /></label>
            <label>Candles kept together<NumField value={f.block} min={1} max={500} step={1} onChange={(block) => set({ block })} /></label>
          </div>
        )}
        <details>
          <summary>Costs and limits: {costs.fee_pct}% fee{costs.sell_tax_pct > 0 ? `, ${costs.sell_tax_pct}% sales tax` : ''}, {costs.slip_pct}% slippage{f.short ? ', short selling' : ''}</summary>
          <div className="lab-fields">
            <label>Money to start<NumField value={f.cash} min={1} step={1000} width={130} onChange={(cash) => set({ cash })} /></label>
            {([['fee_pct', 'Fee each way, %'], ['sell_tax_pct', 'Sales tax, %'], ['slip_pct', 'Slippage, %'], ['lot', 'Lot (0 for any size)']] as const).map(([k, l]) => (
              <label key={k}>{l}<NumField value={costs[k]} min={0} max={k === 'lot' ? 1e9 : 10} onChange={(v) => set({ costs: { ...costs, [k]: v } })} /></label>
            ))}
            <label>Stop loss, % (0 for none)<NumField value={f.stop_pct} min={0} max={99} onChange={(stop_pct) => set({ stop_pct })} /></label>
            <label>Take profit, %<NumField value={f.target_pct} min={0} max={99} onChange={(target_pct) => set({ target_pct })} /></label>
            <label>Trailing stop, %<NumField value={f.trail_pct} min={0} max={99} onChange={(trail_pct) => set({ trail_pct })} /></label>
            <label>Most held, times the money<NumField value={f.leverage} min={0.1} max={10} step={0.5} onChange={(leverage) => set({ leverage })} /></label>
            <label className="cw-check"><input type="checkbox" checked={f.short} onChange={(e) => set({ short: e.target.checked })} /> may sell short</label>
            {f.costs && <button type="button" className="analyze-link" onClick={() => set({ costs: null })}>Usual costs for this exchange</button>}
          </div>
        </details>
        <div className="cw-row wrap">
          <span className="seg">
            {KINDS.map((k) => <button key={k.key} type="button" className={k.key === kind ? 'active' : ''} onClick={() => setKind(k.key)}>{k.label}</button>)}
          </span>
          <button type="button" className="run-btn" disabled={busy || f.ids.length === 0} onClick={() => void run(kind)}>{busy ? 'Working…' : about.run}</button>
          <span className="cw-dim">{about.about}</span>
        </div>
      </section>
      {err && <div className="cw-err card">{err}</div>}
      {answer && answer.kind === kind && !err && (
        <div className="lab" style={{ opacity: busy ? 0.5 : 1 }}>
          {answer.kind === 'backtest' && <BacktestView d={answer.d} />}
          {answer.kind === 'compare' && <CompareView d={answer.d} onPick={(id) => use(id, {})} />}
          {answer.kind === 'optimise' && <OptimiseView d={answer.d} s={s} onPick={(p) => use(answer.d.strategy.id, p)} />}
          {answer.kind === 'walk_forward' && <WalkView d={answer.d} />}
          {answer.kind === 'monte_carlo' && <MonteView d={answer.d} />}
        </div>
      )}
    </>
  )
}

type Said = [string, ('good' | 'bad' | '')?]

function Verdict({ says }: { says: (Said | false | null)[] }) {
  return <ul className="card lab-verdict">{says.filter((x): x is Said => !!x).map(([t, c]) => <li key={t} className={c || undefined}><span>{t}</span></li>)}</ul>
}

function Stats({ cells, big }: { cells: [string, React.ReactNode, string?][]; big?: boolean }) {
  return <div className={`cw-stats${big ? ' big' : ''}`}>{cells.map(([k, v, tip]) => <div key={k} title={tip}><span>{k}</span><b>{v}</b></div>)}</div>
}

const toned = (v: number | null | undefined, d = 1) => <span className={pctClass(v)}>{pct(v, d)}</span>
const settings = (p: Record<string, number>) => Object.entries(p).map(([k, v]) => `${k} ${v}`).join(', ')
const WHY = { signal: 'signal', stop: 'stop loss', target: 'take profit', trail: 'trailing stop', ruin: 'money used up', open: 'still open' }

/** Points ahead of, or behind, buying and keeping. */
function against(r: Report): Said | null {
  if (r.return_pct === null || r.benchmark?.return_pct == null) return null
  const gap = r.return_pct - r.benchmark.return_pct
  const how = gap < 0 ? 'Did worse than' : r.return_pct < 0 ? 'Lost less than' : 'Beat'
  return [`${how} buying and holding: ${pct(r.return_pct)} against ${pct(r.benchmark.return_pct)}.`, gap >= 0 ? 'good' : 'bad']
}

function Curves({ d }: { d: { interval: string; curve: Backtest['curve'] } }) {
  const c = d.curve
  return (
    <section className="card">
      <LineChart
        title="Money" along={candles(c.times, d.interval)} fmt={fmtShort} zero={c.equity[0] ?? undefined}
        lines={[{ name: 'Strategy', color: 'var(--accent)', values: c.equity }, { name: 'Buy and hold', color: 'var(--text-muted)', values: c.benchmark, thin: true }]}
      />
      <LineChart title="Below its highest" along={candles(c.times, d.interval)} fmt={(v) => `${v.toFixed(0)}%`} height={120} zero={0} fill lines={[{ name: 'Fall', color: 'var(--down)', values: c.drawdown_pct }]} />
    </section>
  )
}

function Figures({ r }: { r: Report }) {
  const t = r.trades
  return (
    <section className="card">
      <h3>All figures</h3>
      <Stats
        cells={[
          ['Return a year', toned(r.cagr_pct)], ['Swings a year', `${plain(r.volatility_pct, 1)}%`, 'Yearly volatility'],
          ['Sharpe', plain(r.sharpe), 'Yearly return for each unit of swings; above 1 is good'], ['Sortino', plain(r.sortino), 'The same, counting falls only'],
          ['Calmar', plain(r.calmar), 'Yearly return over the worst fall'], ['Omega', plain(r.omega), 'Gains over losses, candle by candle'],
          ['Ulcer index', plain(r.ulcer_index, 1), 'How deep and long the falls were'], ['Bad day (1 in 20)', `−${plain(r.var95_pct, 1)}%`, 'Value at risk, 95%'],
          ['Average bad day', `−${plain(r.cvar95_pct, 1)}%`, 'Expected shortfall, 95%'], ['Skew', plain(r.skew)], ['Fat tails', plain(r.excess_kurtosis, 1), 'Excess kurtosis; 0 is normal'],
          ['Won', t.win_rate_pct == null ? '—' : `${t.win_rate_pct.toFixed(0)}%`], ['Profit factor', plain(t.profit_factor), 'Won for each 1 lost'],
          ['Average trade', toned(t.average_pct, 2)], ['Average win / loss', `${pct(t.average_win_pct)} / ${pct(t.average_loss_pct)}`],
          ['Best / worst trade', `${pct(t.best_pct)} / ${pct(t.worst_pct)}`], ['Candles a trade', plain(t.average_bars, 1)], ['Losses in a row', plain(t.most_losses_in_a_row, 0)],
          ['System quality', plain(t.sqn), 'Van Tharp’s SQN; above 2 is good'], ['Kelly', t.kelly_pct == null ? '—' : `${t.kelly_pct.toFixed(0)}%`, 'The most a gambler would stake; far too much in practice'],
          ['Beta', plain(r.benchmark?.beta), 'How much it moves with buying and holding'], ['Alpha a year', toned(r.benchmark?.alpha_pct)],
          ['Fees and slippage', `${plain(r.costs.total_pct_of_start, 1)}%`, 'Of the money at the start'], ['Turnover a year', `${plain(r.costs.turnover_a_year, 1)}×`],
        ]}
      />
    </section>
  )
}

function BacktestView({ d }: { d: Backtest }) {
  const day = dated(d.interval)
  const r = d.report
  const [shown, setShown] = useState(50)
  const luck = d.chance_timing_is_luck_pct
  const double = d.cost_levels.find((c) => c.times === 2)
  const holds = d.now.filter((n) => n.part)
  const next = holds.length === 0
    ? 'nothing'
    : holds.map((n) => `${n.part! < 0 ? 'short ' : ''}${Math.abs(n.part! * 100).toFixed(0)}% in ${n.id}`).join(', ')
  return (
    <>
      <Verdict
        says={[
          against(r),
          luck !== null && (luck < 5
            ? [`The timing looks real: only ${luck < 1 ? 'under 1' : luck.toFixed(0)}% of the same holdings at other times did as well.`, 'good']
            : [`The timing may be luck: ${luck.toFixed(0)}% of the same holdings at other times did as well. Under 5% would be convincing.`, 'bad']),
          (r.trades.count ?? 0) < 30 && [`Only ${r.trades.count} finished trades. That is too few to be sure of anything.`, 'bad'],
          r.return_pct !== null && r.return_pct > 0 && double?.return_pct != null && double.return_pct <= 0 && ['At twice these costs it would lose money.', 'bad'],
          r.ruined && ['It lost everything.', 'bad'],
          [`From the next open it wants to hold ${next}${d.now.some((n) => n.new) ? ', which is a change' : ''}.${d.last_bar_open ? ' The newest candle is still open, so this can change.' : ''}`],
        ]}
      />
      <section className="card">
        <Stats
          big
          cells={[
            ['Return', toned(r.return_pct)], ['Buy and hold', toned(r.benchmark?.return_pct)], ['Return a year', toned(r.cagr_pct)], ['Sharpe', plain(r.sharpe)],
            ['Worst fall', toned(r.max_drawdown_pct)], ['Trades', r.trades.count], ['Won', r.trades.win_rate_pct == null ? '—' : `${r.trades.win_rate_pct.toFixed(0)}%`],
            ['Time in the market', `${plain(r.time_in_market_pct, 0)}%`],
          ]}
        />
      </section>
      <Curves d={d} />
      <section className="card"><h3>Month by month, %</h3><Months months={r.months} years={r.calendar_years} /></section>
      <Figures r={r} />
      <div className="lab-cols">
        <section className="card">
          <h3>Worst falls</h3>
          <table className="table cw-table">
            <thead><tr><th className="num">Depth</th><th>From</th><th>Lowest</th><th>Recovered</th><th className="num">Days</th></tr></thead>
            <tbody>{r.drawdowns.map((x) => <tr key={x.from}><td className="num delta-down">{pct(x.depth_pct)}</td><td>{day(x.from)}</td><td>{day(x.lowest)}</td><td>{x.recovered === null ? 'not yet' : day(x.recovered)}</td><td className="num">{x.days.toFixed(0)}</td></tr>)}</tbody>
          </table>
        </section>
        <section className="card">
          <h3>If costs were different</h3>
          <table className="table cw-table">
            <thead><tr><th>Costs</th><th className="num">Return</th><th className="num">Sharpe</th></tr></thead>
            <tbody>{d.cost_levels.map((c) => <tr key={c.times}><td>{c.times === 0 ? 'None' : c.times === 1 ? 'As set' : `${c.times} times`}</td><td className={`num ${pctClass(c.return_pct)}`}>{pct(c.return_pct)}</td><td className="num">{plain(c.sharpe)}</td></tr>)}</tbody>
          </table>
        </section>
      </div>
      <section className="card">
        <h3>Trades</h3>
        {d.trades.length === 0 ? <div className="empty">It never traded.</div> : (
          <div className="lab-scroll">
            <table className="table cw-table">
              <thead><tr><th>Market</th><th>Side</th><th>In</th><th className="num">Price</th><th>Out</th><th className="num">Price</th><th className="num">Result</th><th className="num">Worst</th><th className="num">Best</th><th>Why</th></tr></thead>
              <tbody>
                {[...d.trades].reverse().slice(0, shown).map((t) => (
                  <tr key={`${t.id}${t.opened}${t.long}`}>
                    <td>{t.id}</td><td>{t.long ? 'Long' : 'Short'}</td><td>{day(t.opened)}</td><td className="num">{price(t.entry)}</td>
                    <td>{t.reason === 'open' ? '' : day(t.closed)}</td><td className="num">{price(t.exit)}</td><td className={`num ${pctClass(t.pnl_pct)}`}>{pct(t.pnl_pct, 2)}</td>
                    <td className="num">{pct(t.worst_pct)}</td><td className="num">{pct(t.best_pct)}</td><td>{WHY[t.reason]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {d.trades.length > shown && <button type="button" className="analyze-link cw-pad" onClick={() => setShown(shown + 200)}>Show more ({d.trades.length - shown})</button>}
          </div>
        )}
      </section>
    </>
  )
}

const price = (v: number) => fmtDec(v, Math.abs(v) >= 1000 ? 0 : Math.abs(v) >= 10 ? 2 : 4)

function CompareView({ d, onPick }: { d: Compared; onPick: (id: string) => void }) {
  const hold = d.benchmark.return_pct
  const better = d.rows.filter((r) => r.return_pct !== null && hold !== null && r.return_pct > hold && r.strategy !== 'hold').length
  const luck = d.chance_best_better_than_luck_pct
  return (
    <>
      <Verdict
        says={[
          [`${better} of ${d.rows.length} strategies did better than buying and holding, which made ${pct(hold)}.`],
          luck !== null && (luck >= 95
            ? ['The best one did better than the best of this many tries would by luck.', 'good']
            : [`Best of ${d.rows.length} tries: the chance that it is more than luck is ${luck.toFixed(0)}%. 95% would be convincing.`, 'bad']),
        ]}
      />
      <section className="card">
        <div className="lab-scroll" style={{ maxHeight: 640 }}>
          <table className="table cw-table">
            <thead><tr><th>Strategy</th><th>Kind</th><th className="num">Return</th><th className="num">A year</th><th className="num">Sharpe</th><th className="num">Worst fall</th><th className="num" title="One still open at the end is not counted">Finished trades</th></tr></thead>
            <tbody>
              {d.rows.map((r) => (
                <tr key={r.strategy} className="clickable-row" title="Test this one" onClick={() => onPick(r.strategy)}>
                  <td><button type="button" className="analyze-link" onClick={(e) => { e.stopPropagation(); onPick(r.strategy) }}>{r.name}</button></td>
                  <td className="cw-dim">{r.group}</td><td className={`num ${pctClass(r.return_pct)}`}>{pct(r.return_pct)}</td>
                  <td className={`num ${pctClass(r.cagr_pct)}`}>{pct(r.cagr_pct)}</td><td className="num">{plain(r.sharpe)}</td><td className="num">{pct(r.max_drawdown_pct)}</td><td className="num">{r.trades}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  )
}

function OptimiseView({ d, s, onPick }: { d: Optimised; s: Strategy; onPick: (p: Record<string, number>) => void }) {
  const e = d.evidence
  const label = (k: string) => s.params.find((p) => p.key === k)?.label ?? k
  return (
    <>
      <Verdict
        says={[
          [`Best of ${d.tried}: ${settings(d.best.params)}, with a score of ${plain(d.best.score)}.`],
          e.chance_better_than_luck_pct !== null && (e.chance_better_than_luck_pct >= 95
            ? ['It did better than the best of this many tries would by luck.', 'good']
            : [`The chance that it is more than luck is ${e.chance_better_than_luck_pct.toFixed(0)}%. 95% would be convincing.`, 'bad']),
          e.chance_overfitted_pct !== null && [`Settings that were best on one half of the candles were below average on the other half ${e.chance_overfitted_pct.toFixed(0)}% of the time.`, e.chance_overfitted_pct < 20 ? 'good' : 'bad'],
          e.score_of_neighbours !== null && [`Settings next to the best scored ${plain(e.score_of_neighbours)} on average. The closer to the best, the sounder it is.`],
          ['Walk forward shows what these would have done on candles they were not chosen from.'],
        ]}
      />
      {d.map && (
        <section className="card">
          <h3>Score of each pair</h3>
          <ScoreMap
            x={label(d.map.x)} y={label(d.map.y)} xs={d.map.xs} ys={d.map.ys} scores={d.map.scores} best={[d.best.params[d.map.x], d.best.params[d.map.y]]}
            onPick={(x, y) => onPick({ ...d.best.params, [d.map!.x]: x, [d.map!.y]: y })}
          />
        </section>
      )}
      <section className="card">
        <h3>{d.rows.length < d.tried ? `The best ${d.rows.length} of ${d.tried}` : `All ${d.tried} tried`}</h3>
        <div className="lab-scroll">
          <table className="table cw-table">
            <thead><tr><th>Settings</th><th className="num">Score</th><th className="num">Return</th><th className="num">Sharpe</th><th className="num">Worst fall</th><th className="num" title="One still open at the end is not counted">Finished trades</th><th /></tr></thead>
            <tbody>
              {d.rows.map((r) => (
                <tr key={settings(r.params)}>
                  <td>{settings(r.params)}</td><td className="num">{plain(r.score)}</td><td className={`num ${pctClass(r.return_pct)}`}>{pct(r.return_pct)}</td>
                  <td className="num">{plain(r.sharpe)}</td><td className="num">{pct(r.max_drawdown_pct)}</td><td className="num">{r.trades}</td>
                  <td className="num"><button type="button" className="analyze-link" onClick={() => onPick(r.params)}>Test</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  )
}

function WalkView({ d }: { d: WalkForward }) {
  const day = dated(d.interval)
  const r = d.report
  return (
    <>
      <Verdict
        says={[
          [`On candles it had not seen it made ${pct(d.test_cagr_pct)} a year, against ${pct(d.train_cagr_pct)} where its settings were chosen.`, (d.test_cagr_pct ?? 0) > 0 ? 'good' : 'bad'],
          [`${d.windows_won} of ${d.windows.length} tests ended higher.`, d.windows_won * 2 > d.windows.length ? 'good' : 'bad'],
          against(r),
        ]}
      />
      <Curves d={d} />
      <section className="card">
        <h3>Each test</h3>
        <div className="lab-scroll">
          <table className="table cw-table">
            <thead><tr><th>Learned from</th><th>Tested</th><th>Settings</th><th className="num">Return learning</th><th className="num">Return tested</th><th className="num">Sharpe tested</th><th className="num" title="One still open at the end is not counted">Finished trades</th></tr></thead>
            <tbody>
              {d.windows.map((w) => (
                <tr key={w.test_from}>
                  <td>{day(w.train_from)}</td><td>{day(w.test_from)} to {day(w.test_to)}</td><td>{settings(w.params)}</td><td className={`num ${pctClass(w.train.return_pct)}`}>{pct(w.train.return_pct)}</td>
                  <td className={`num ${pctClass(w.test.return_pct)}`}>{pct(w.test.return_pct)}</td><td className="num">{plain(w.test.sharpe)}</td><td className="num">{w.test.trades}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <Figures r={r} />
    </>
  )
}

function MonteView({ d }: { d: MonteCarlo }) {
  const loss = d.chance_of_loss_pct ?? 0
  return (
    <>
      <Verdict
        says={[
          [`${loss.toFixed(0)}% of ${d.sims.toLocaleString('en-US')} simulations ended with a loss.`, loss < 10 ? 'good' : 'bad'],
          [`One in twenty fell by ${plain(d.max_drawdown_pct[0] === null ? null : Math.abs(d.max_drawdown_pct[0]), 0)}% or more on the way. The real run's worst fall was ${plain(d.real.max_drawdown_pct === null ? null : Math.abs(d.real.max_drawdown_pct), 0)}%.`],
          (d.chance_of_halving_pct ?? 0) >= 1 && [`${d.chance_of_halving_pct!.toFixed(0)}% lost half the money at some point.`, 'bad'],
          ['This mixes returns that happened. A kind of market that is not in these candles is not in here either.'],
        ]}
      />
      <section className="card"><Fan title="Return of the simulations" along={candles(d.times, d.interval)} paths={d.paths} /></section>
      <section className="card">
        <table className="table cw-table">
          <thead><tr><th /><th className="num">Worst 1 in 20</th><th className="num">Worst quarter</th><th className="num">Middle</th><th className="num">Best quarter</th><th className="num">Best 1 in 20</th><th className="num">Real run</th></tr></thead>
          <tbody>
            <tr><td>Return</td>{d.return_pct.map((v, i) => <td key={i} className={`num ${pctClass(v)}`}>{pct(v)}</td>)}<td className="num">{pct(d.real.return_pct)}</td></tr>
            <tr><td>Worst fall</td>{d.max_drawdown_pct.map((v, i) => <td key={i} className="num">{pct(v)}</td>)}<td className="num">{pct(d.real.max_drawdown_pct)}</td></tr>
          </tbody>
        </table>
      </section>
    </>
  )
}
