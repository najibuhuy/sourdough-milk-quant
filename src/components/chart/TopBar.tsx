import { useEffect, useState } from 'react'
import { alertStore } from '../../chart/alerts'
import { activeEngine, useInfo } from '../../chart/bench'
import { fetchBars } from '../../chart/feed'
import { compareIntervals, intervalLabel, intervalName, INTERVALS, isIntraday, parseInterval, splitInterval } from '../../chart/interval'
import { LAYOUTS, parseLayout, type Split } from '../../chart/layouts'
import { stopReplay } from '../../chart/replay'
import { hasHours, hoursOf } from '../../chart/sessions'
import { CHART_TYPES, type ChartType } from '../../chart/types'
import { download, uid } from '../../chart/util'
import {
  activeCell, patchActive, patchLayout, patchSettings, redoDrawing, saveState, session, toast,
  undoDrawing, workspace,
} from '../../chart/workspace'
import { useStore } from '../../lib/tinyStore'
import { Drop, errText, Icon, IconBtn } from './ui'

const TYPE_ICONS: Record<ChartType, string> = {
  candles: "<path d='M5 2v2M5 11v3M11 2v3M11 10v4'/><rect x='3.5' y='4' width='3' height='7' fill='currentColor'/><rect x='9.5' y='5' width='3' height='5'/>",
  hollow: "<path d='M5 2v2M5 11v3M11 2v3M11 10v4'/><rect x='3.5' y='4' width='3' height='7'/><rect x='9.5' y='5' width='3' height='5'/>",
  heikin: "<path d='M4 6v2M4 12v2M8 4v2M8 10v2M12 2v2M12 8v2'/><rect x='2.7' y='8' width='2.6' height='4'/><rect x='6.7' y='6' width='2.6' height='4'/><rect x='10.7' y='4' width='2.6' height='4'/>",
  renko: "<rect x='2' y='9' width='4' height='4'/><rect x='6' y='5' width='4' height='4'/><rect x='10' y='1.5' width='4' height='3.5'/>",
  bars: "<path d='M5 3v10M3 6h2M5 10h2M11 2v10M9 5h2M11 8h2'/>",
  line: "<path d='m2 11 4-5 3 3 5-6'/>",
  area: "<path d='m2 11 4-5 3 3 5-6v10H2z' fill='currentColor' fill-opacity='.3'/>",
  baseline: "<path d='M2 8h12' stroke-dasharray='1.5 1.5'/><path d='m2 11 4-6 3 5 5-7'/>",
}

export function TopBar() {
  const conf = useStore(workspace, (s) => s.layout.cells[s.layout.active])
  const settings = useStore(workspace, (s) => s.settings)
  const maximized = useStore(session, (s) => s.maximized)
  const replay = useStore(session, (s) => s.replay)
  const picking = useStore(session, (s) => s.picking)
  const bottom = useStore(session, (s) => s.bottom)
  const alerts = useStore(alertStore, (s) => s.alerts.filter((a) => a.active).length)
  const save = useStore(saveState, (s) => s)
  const [full, toggleFull] = useFullscreen()
  const starred = [...settings.starred].sort(compareIntervals)

  return (
    <div className="cw-top" role="toolbar" aria-label="Chart">
      <button type="button" className="cw-tb sym" title="Change symbol (Ctrl+K)" onClick={() => session.set({ dialog: { k: 'search', text: '', mode: 'open' } })}>
        <Icon name="search" /> <b>{conf.id}</b>
      </button>
      <IconBtn icon="compare" label="Compare with another market" onClick={() => session.set({ dialog: { k: 'search', text: '', mode: 'compare' } })} />
      <i className="cw-sep" />
      {starred.map((iv) => (
        <button key={iv} type="button" className={`cw-tb${iv === conf.interval ? ' on' : ''}`} title={intervalName(iv)} onClick={() => patchActive({ interval: iv })}>
          {intervalLabel(iv)}
        </button>
      ))}
      <Drop title="Intervals" on={!starred.includes(conf.interval)} label={<>{starred.includes(conf.interval) ? '' : intervalLabel(conf.interval)} ⌄</>}>
        {(close) => <Intervals close={close} />}
      </Drop>
      <HoursSwitch id={conf.id} interval={conf.interval} />
      <i className="cw-sep" />
      <Drop title="Chart type" label={<Icon svg={TYPE_ICONS[conf.type]} />}>
        {(close) => (
          <div className="cw-menu">
            {CHART_TYPES.map((t) => (
              <button key={t.key} type="button" className="cw-menu-item" onClick={() => { patchActive({ type: t.key }); close() }}>
                <span className="cw-menu-check">{conf.type === t.key ? '✓' : ''}</span>
                <Icon svg={TYPE_ICONS[t.key]} /> <span className="cw-menu-label">{t.label}</span>
              </button>
            ))}
          </div>
        )}
      </Drop>
      <button type="button" className="cw-tb" title="Indicators and strategies (/)" onClick={() => session.set({ dialog: { k: 'indicators' } })}>
        <Icon name="indicators" /> <span className="cw-wide">Indicators</span>
      </button>
      <LayoutDrop />
      <button type="button" className="cw-tb" title="New alert (Alt+A)" onClick={() => session.set({ dialog: { k: 'alert', market: conf.id, price: null } })}>
        <Icon name="bell" /> <span className="cw-wide">Alert</span>{alerts > 0 && <span className="cw-count">{alerts}</span>}
      </button>
      <button type="button" className={`cw-tb${replay || picking ? ' on' : ''}`} title="Bar replay" onClick={() => (replay || picking ? stopReplay() : session.set({ picking: true }))}>
        <Icon name="replay" /> <span className="cw-wide">Replay</span>
      </button>
      <button type="button" className={`cw-tb${bottom ? ' on' : ''}`} title="Strategy tester (Alt+B)" onClick={() => session.set({ bottom: bottom ? null : 'strategy' })}>
        <Icon name="tester" /> <span className="cw-wide">Tester</span>
      </button>
      <button type="button" className={`cw-tb${settings.paper ? ' on' : ''}`} title="Trade on the paper account: simulated money" onClick={() => patchSettings({ paper: !settings.paper })}>
        <Icon name="trade" /> <span className="cw-wide">Paper</span>
      </button>
      <i className="cw-sep" />
      <IconBtn icon="undo" label="Undo drawing (Ctrl+Z)" onClick={undoDrawing} />
      <IconBtn icon="redo" label="Redo drawing (Ctrl+Shift+Z)" onClick={redoDrawing} />
      <span className="cw-grow" />
      {save.error && <span className="cw-err" title={`Kept in this browser only: ${save.error}`}>not saved to the server</span>}
      {maximized !== null && (
        <button type="button" className="cw-tb on" onClick={() => session.set({ maximized: null })}>All charts</button>
      )}
      <IconBtn icon="camera" label="Save a picture (Alt+P)" onClick={() => void snapshot()} />
      <IconBtn icon="download" label="Export candles as CSV" onClick={() => void exportCsv()} />
      <IconBtn icon="max" label="Full screen" on={full} onClick={toggleFull} />
      <IconBtn icon="help" label="Shortcuts (?)" onClick={() => session.set({ dialog: { k: 'shortcuts' } })} />
      <IconBtn icon="gear" label="Settings" onClick={() => session.set({ dialog: { k: 'settings' } })} />
    </div>
  )
}

export async function snapshot() {
  const e = activeEngine()
  const c = activeCell()
  if (!e) return
  const blob = await new Promise<Blob | null>((ok) => e.snapshot().toBlob(ok, 'image/png'))
  if (!blob) return toast('The picture could not be made', true)
  download(`${c.id.replace(/[^\w.-]/g, '_')}_${c.interval}.png`, blob)
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
    toast('Picture saved, and copied to the clipboard')
  } catch {
    toast('Picture saved') // no clipboard on this page
  }
}

/** All the candles the chart has loaded, or the last thousand. */
export async function exportCsv() {
  const c = activeCell()
  try {
    let bars = activeEngine()?.bars ?? []
    if (c.type === 'renko' || c.type === 'heikin' || bars.length === 0) bars = (await fetchBars(c.id, c.interval, undefined, 5000, hoursOf(c.id, c.interval))).bars
    const rows = bars.map((b) => [isIntraday(c.interval) ? new Date(b.t).toISOString() : new Date(b.t).toISOString().slice(0, 10), b.o, b.h, b.l, b.c, b.v].join(','))
    download(`${c.id.replace(/[^\w.-]/g, '_')}_${c.interval}.csv`, new Blob([`time,open,high,low,close,volume\n${rows.join('\n')}\n`], { type: 'text/csv' }))
    toast(`${bars.length} candles exported`)
  } catch (e) {
    toast(errText(e), true)
  }
}

/** The whole session or the regular hours, for a market that has both. */
function HoursSwitch({ id, interval }: { id: string; interval: string }) {
  const s = useStore(workspace, (w) => w.settings)
  const { type } = useInfo(id)
  if (!isIntraday(interval) || !hasHours(id, type)) return null
  const stock = id.startsWith('US:')
  const all = stock ? s.stocksExt : !s.futuresRth
  const put = (on: boolean) => patchSettings(stock ? { stocksExt: on } : { futuresRth: !on })
  return (
    <span className="cw-hours" role="group" aria-label="Trading hours">
      <button type="button" className={`cw-tb${all ? ' on' : ''}`} aria-pressed={all} onClick={() => put(true)} title={stock ? 'Extended hours: pre-market and after-hours too, 4:00 to 20:00 in New York' : 'Electronic hours: the whole session, 18:00 to 17:00 in New York'}>ETH</button>
      <button type="button" className={`cw-tb${all ? '' : ' on'}`} aria-pressed={!all} onClick={() => put(false)} title={`Regular hours: 9:30 to ${stock ? '16:00' : '16:15'} in New York`}>RTH</button>
    </span>
  )
}

const UNITS: [string, string][] = [['s', 'Seconds'], ['m', 'Minutes'], ['h', 'Hours'], ['d', 'Days'], ['w', 'Weeks'], ['M', 'Months']]

function Intervals({ close }: { close: () => void }) {
  const settings = useStore(workspace, (s) => s.settings)
  const cur = useStore(workspace, (s) => s.layout.cells[s.layout.active].interval)
  const [text, setText] = useState('')
  const [unit, setUnit] = useState('m')
  const all = [...new Set([...INTERVALS, ...settings.intervals, cur])].sort(compareIntervals)
  const made = parseInterval(`${text}${unit}`)
  const add = () => {
    if (!made) return
    patchSettings({ intervals: [...new Set([...settings.intervals, made])].sort(compareIntervals) })
    patchActive({ interval: made })
    close()
  }
  return (
    <div className="cw-intervals">
      {UNITS.map(([u, name]) => {
        const list = all.filter((iv) => splitInterval(iv).unit === u)
        return list.length === 0 ? null : (
          <div key={u}>
            <h4>{name}</h4>
            {list.map((iv) => (
              <div key={iv} className={`cw-iv${iv === cur ? ' on' : ''}`}>
                <button type="button" onClick={() => { patchActive({ interval: iv }); close() }}>{intervalName(iv)}</button>
                {!INTERVALS.includes(iv) && (
                  <IconBtn icon="x" size={12} label={`Remove ${iv}`} onClick={() => patchSettings({ intervals: settings.intervals.filter((x) => x !== iv), starred: settings.starred.filter((x) => x !== iv) })} />
                )}
                <IconBtn
                  icon="star" size={13} on={settings.starred.includes(iv)} label="Keep on the toolbar"
                  onClick={() => patchSettings({ starred: settings.starred.includes(iv) ? settings.starred.filter((x) => x !== iv) : [...settings.starred, iv] })}
                />
              </div>
            ))}
          </div>
        )
      })}
      <form className="cw-row" onSubmit={(e) => { e.preventDefault(); add() }}>
        <input className="trade-input" style={{ width: 64 }} placeholder="90" inputMode="numeric" value={text} onChange={(e) => setText(e.target.value)} aria-label="Custom interval" />
        <select className="trade-input" value={unit} onChange={(e) => setUnit(e.target.value)} aria-label="Unit">
          {UNITS.map(([u, n]) => <option key={u} value={u}>{n.toLowerCase()}</option>)}
        </select>
        <button type="submit" className="run-btn" disabled={!made}>Add</button>
      </form>
    </div>
  )
}

/** The layout as a small drawing of itself. */
function LayoutIcon({ id }: { id: string }) {
  const lines: string[] = []
  const walk = (s: Split, x: number, y: number, w: number, h: number) => {
    s.kids.forEach((k, i) => {
      const n = s.kids.length
      const kx = s.across ? x + (w * i) / n : x
      const ky = s.across ? y : y + (h * i) / n
      if (i > 0) lines.push(s.across ? `M${kx} ${y}v${h}` : `M${x} ${ky}h${w}`)
      walk(k, kx, ky, s.across ? w / n : w, s.across ? h : h / n)
    })
  }
  walk(parseLayout(id).root, 1.5, 2.5, 13, 11)
  return <Icon size={22} svg={`<rect x='1.5' y='2.5' width='13' height='11' rx='1'/><path d='${lines.join('')}' stroke-width='.9'/>`} />
}

function LayoutDrop() {
  const l = useStore(workspace, (s) => s.layout)
  const [name, setName] = useState('')
  const sync = (k: keyof typeof l.sync, label: string) => (
    <label className="cw-check" key={k}>
      <input
        type="checkbox" checked={l.sync[k]}
        onChange={(e) => {
          patchLayout({ sync: { ...l.sync, [k]: e.target.checked } })
          // the others take the active chart's at once, not at its next change
          const c = activeCell()
          if (e.target.checked && k === 'symbol') patchActive({ id: c.id })
          if (e.target.checked && k === 'interval') patchActive({ interval: c.interval })
        }}
      />
      {label}
    </label>
  )
  return (
    <Drop title="Layout" label={<><LayoutIcon id={l.layout} /></>}>
      {(close) => (
        <div className="cw-layouts">
          {LAYOUTS.map((row, i) => (
            <div key={i} className="cw-layout-row">
              <span className="num">{i + 1}</span>
              {row.map((k) => (
                <button
                  key={k.id} type="button" className={`cw-ib${k.id === l.layout ? ' on' : ''}`} title={`${i + 1} chart${i ? 's' : ''}, ${k.id}`}
                  onClick={() => {
                    patchLayout({ layout: k.id, active: Math.min(l.active, i) })
                    session.set({ maximized: null })
                    close()
                  }}
                >
                  <LayoutIcon id={k.id} />
                </button>
              ))}
            </div>
          ))}
          <h4>Keep the charts together</h4>
          <div className="cw-row wrap">
            {sync('symbol', 'Symbol')}{sync('interval', 'Interval')}{sync('crosshair', 'Crosshair')}{sync('time', 'Time')}
          </div>
          <h4>Saved layouts</h4>
          {l.saved.map((s) => (
            <div key={s.id} className="cw-iv">
              <button type="button" onClick={() => { patchLayout({ layout: s.layout, cells: s.cells, active: 0 }); session.set({ maximized: null, selected: null }); close() }}>
                {s.name}
              </button>
              <IconBtn icon="download" size={13} label="Save the charts as they are now under this name" onClick={() => { patchLayout({ saved: l.saved.map((x) => (x.id === s.id ? { ...x, layout: l.layout, cells: l.cells } : x)) }); toast(`${s.name} saved`) }} />
              <IconBtn icon="x" size={12} label={`Delete ${s.name}`} onClick={() => patchLayout({ saved: l.saved.filter((x) => x.id !== s.id) })} />
            </div>
          ))}
          <form className="cw-row" onSubmit={(e) => {
            e.preventDefault()
            if (!name.trim()) return
            patchLayout({ saved: [...l.saved, { id: uid(), name: name.trim(), layout: l.layout, cells: l.cells }] })
            setName('')
          }}>
            <input className="trade-input" placeholder="Name these charts" value={name} onChange={(e) => setName(e.target.value)} />
            <button type="submit" className="run-btn" disabled={!name.trim()}>Save</button>
          </form>
        </div>
      )}
    </Drop>
  )
}

/** Fills the window with the workspace; Esc or F11 leaves. */
export function useFullscreen(): [boolean, () => void] {
  const [on, setOn] = useState(!!document.fullscreenElement)
  useEffect(() => {
    const f = () => setOn(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', f)
    return () => document.removeEventListener('fullscreenchange', f)
  }, [])
  return [on, () => void (on ? document.exitFullscreen() : document.documentElement.requestFullscreen().catch(() => {}))]
}

