import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { pullWorkspace } from '../chart/workspace'
import { errText } from '../components/chart/ui'
import { BacktestLab } from '../components/lab/BacktestLab'
import { ToolLab } from '../components/lab/ToolLab'
import type { Strategy } from '../lab/api'
import type { Tool } from '../lab/tools'
import { getJson } from '../lib/api'
import '../components/chart.css'
import '../components/chart/workspace.css'
import '../components/lab/lab.css'

type Area = 'portfolio' | 'pricing' | 'stats' | 'valuation'
type Catalogue = { backtest: { strategies: Strategy[] } } & Partial<Record<Area, Tool[]>>

const TABS: { key: 'backtest' | Area; label: string; about: string }[] = [
  { key: 'backtest', label: 'Backtest', about: 'Test a trading idea on past prices, and see whether the result means anything.' },
  { key: 'portfolio', label: 'Portfolio', about: 'How much of each market to hold, how much it could lose, and what drove the result.' },
  { key: 'pricing', label: 'Pricing', about: 'What options, bonds, credit and mortgages are worth, and how they move.' },
  { key: 'stats', label: 'Statistics', about: 'Tests, forecasts and models on price history.' },
  { key: 'valuation', label: 'Valuation', about: 'What a company or a deal is worth. The figures are examples; put your own in.' },
]

/** Tests of trading ideas, and the sums behind them. */
export function Lab() {
  const [c, setC] = useState<Catalogue | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [query, setQuery] = useSearchParams()
  useEffect(() => {
    void pullWorkspace()
    getJson<Catalogue>('/api/quant/catalogue').then(setC).catch((e) => setErr(errText(e)))
  }, [])
  const tabs = TABS.filter((t) => t.key === 'backtest' || (c?.[t.key]?.length ?? 0) > 0)
  const tab = tabs.find((t) => t.key === query.get('tab')) ?? tabs[0]
  return (
    <div className="lab">
      <div>
        <h1 className="page-title">Quant Lab</h1>
        <p className="page-sub">{tab.about} Past results don’t promise future ones.</p>
      </div>
      {c && (
        <div className="cw-tabs" role="tablist">
          {tabs.map((t) => <button key={t.key} type="button" role="tab" aria-selected={t === tab} className={t === tab ? 'on' : ''} onClick={() => setQuery(t.key === 'backtest' ? {} : { tab: t.key }, { replace: true })}>{t.label}</button>)}
        </div>
      )}
      {err ? <div className="card cw-err">{err}</div> : !c ? <div className="empty">Loading…</div> : tab.key === 'backtest'
        ? <BacktestLab strategies={c.backtest.strategies} />
        : <ToolLab key={tab.key} area={tab.key} tools={c[tab.key]!} />}
    </div>
  )
}
