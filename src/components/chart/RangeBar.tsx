import { useEffect, useState } from 'react'
import { activeEngine, useEngine, useInfo } from '../../chart/bench'
import { seriesOf } from '../../chart/feed'
import { fmtClock, TIMEZONES } from '../../chart/time'
import { activeCell, displayZone, patchActive, patchSettings, session, toast, workspace } from '../../chart/workspace'
import { useStore } from '../../lib/tinyStore'

const DAY = 86_400_000
/** How far back, and the interval that shows it best. */
const RANGES: { key: string; days: number | null; interval: string }[] = [
  { key: '1D', days: 1, interval: '1m' }, { key: '5D', days: 5, interval: '5m' },
  { key: '1M', days: 30, interval: '30m' }, { key: '3M', days: 91, interval: '1h' },
  { key: '6M', days: 182, interval: '2h' }, { key: 'YTD', days: null, interval: '1d' },
  { key: '1Y', days: 365, interval: '1d' }, { key: '5Y', days: 1826, interval: '1w' },
  { key: 'All', days: Infinity, interval: '1M' },
]

/** Change to the range's interval, load back as far, and show it. */
async function showRange(days: number | null, interval: string) {
  const { id } = activeCell()
  patchActive({ interval })
  const s = seriesOf(id, interval)
  const t0 = Date.now()
  while (s.bars.length === 0 && !s.error && Date.now() - t0 < 15_000) await new Promise((r) => setTimeout(r, 60))
  if (s.bars.length === 0) return toast(s.error ?? 'No candles yet, try again', true)
  const end = s.bars[s.bars.length - 1].t
  const from = days === null ? Date.UTC(new Date(end).getUTCFullYear(), 0, 1) : days === Infinity ? -Infinity : end - days * DAY
  await s.loadTo(from)
  const now = activeCell()
  if (now.id !== id || now.interval !== interval) return // moved on meanwhile
  // the chart must have the bars before it can show them
  requestAnimationFrame(() => requestAnimationFrame(() => activeEngine()?.showRange(Math.max(from, s.bars[0].t), end)))
}

export function RangeBar() {
  const active = useStore(workspace, (s) => s.layout.active)
  const conf = useStore(workspace, (s) => s.layout.cells[s.layout.active])
  const tz = useStore(workspace, (s) => s.settings.tz)
  const info = useInfo(conf.id)
  const engine = useEngine(active)
  const [busy, setBusy] = useState(false)
  const [clock, setClock] = useState(Date.now())
  useEffect(() => {
    const t = setInterval(() => setClock(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  const zone = displayZone(tz, info.timezone)
  const scale = (p: Partial<typeof conf.scale>) => patchActive({ scale: { ...conf.scale, ...p } })
  return (
    <div className="cw-range">
      {RANGES.map((r) => (
        <button
          key={r.key} type="button" className="cw-tb" disabled={busy} title={`Last ${r.key}, in ${r.interval} candles`}
          onClick={() => {
            setBusy(true)
            void showRange(r.days, r.interval).finally(() => setBusy(false))
          }}
        >
          {r.key}
        </button>
      ))}
      <i className="cw-sep" />
      <button type="button" className="cw-tb" title="Go to a date (Alt+G)" onClick={() => session.set({ dialog: { k: 'goto' } })}>Go to…</button>
      <span className="cw-grow" />
      <span className="num cw-dim">{fmtClock(clock, zone, true)}</span>
      <select className="cw-plain" value={tz} aria-label="Time zone" onChange={(e) => patchSettings({ tz: e.target.value })}>
        <option value="">Browser time</option>
        <option value="exchange">Exchange time</option>
        {TIMEZONES.map((z) => <option key={z} value={z}>{z.replace(/_/g, ' ')}</option>)}
      </select>
      <i className="cw-sep" />
      <button type="button" className={`cw-tb${conf.scale.percent ? ' on' : ''}`} title="Percent scale" onClick={() => scale({ percent: !conf.scale.percent })}>%</button>
      <button type="button" className={`cw-tb${conf.scale.log ? ' on' : ''}`} title="Logarithmic scale" onClick={() => scale({ log: !conf.scale.log })}>log</button>
      <button type="button" className={`cw-tb${engine?.isAuto ? ' on' : ''}`} title="Fit the scale to what is in sight" onClick={() => engine?.autoScale()}>auto</button>
    </div>
  )
}
