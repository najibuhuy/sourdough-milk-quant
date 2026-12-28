import { useRef, useState } from 'react'
import { seriesOf } from '../../chart/feed'
import { isIntraday } from '../../chart/interval'
import { fromLocal, TIMEZONES } from '../../chart/time'
import { useInfo } from '../../chart/bench'
import { download } from '../../chart/util'
import {
  activeCell, displayZone, exportWorkspace, importWorkspace, patchSettings, session, toast, workspace,
} from '../../chart/workspace'
import { useStore } from '../../lib/tinyStore'
import { askNotify } from './AlertDialog'
import { ColorField, errText, Modal, NumField } from './ui'

const close = () => session.set({ dialog: null })

export function SettingsDialog() {
  const s = useStore(workspace, (w) => w.settings)
  const file = useRef<HTMLInputElement>(null)
  const check = (k: 'grid' | 'highLow' | 'countdown' | 'rail' | 'stayInTool', label: string) => (
    <label><span>{label}</span><input type="checkbox" checked={s[k]} onChange={(e) => patchSettings({ [k]: e.target.checked })} /></label>
  )
  return (
    <Modal title="Chart settings" onClose={close} foot={<><span className="cw-grow" /><button type="button" className="run-btn" onClick={close}>Done</button></>}>
      <div className="cw-form">
        <label><span>Theme</span>
          <select className="trade-input" value={s.theme} onChange={(e) => patchSettings({ theme: e.target.value as typeof s.theme })}>
            <option value="dark">Dark</option><option value="black">Black</option><option value="light">Light</option>
          </select>
        </label>
        <label><span>Rising and falling</span>
          <span className="cw-row">
            <ColorField label="Rising" value={s.up} onChange={(up) => patchSettings({ up })} />
            <ColorField label="Falling" value={s.down} onChange={(down) => patchSettings({ down })} />
            <button type="button" className="analyze-link" onClick={() => patchSettings({ up: s.down, down: s.up })}>Swap</button>
          </span>
        </label>
        <label><span>Time zone</span>
          <select className="trade-input" value={s.tz} onChange={(e) => patchSettings({ tz: e.target.value })}>
            <option value="">Browser time</option><option value="exchange">Exchange time</option>
            {TIMEZONES.map((z) => <option key={z} value={z}>{z.replace(/_/g, ' ')}</option>)}
          </select>
        </label>
        {check('grid', 'Grid')}
        {check('highLow', 'Mark the high and low in sight')}
        {check('countdown', 'Count down to the candle’s close')}
        {check('rail', 'Drawing tools on the left')}
        {check('stayInTool', 'Keep drawing with the same tool')}
        <label title="0 sizes the bricks by the average true range"><span>Renko brick size</span><NumField value={s.renkoBox} min={0} onChange={(renkoBox) => patchSettings({ renkoBox })} /></label>
        <label><span>Browser notifications for alerts</span>
          <input type="checkbox" checked={s.notify} onChange={(e) => (e.target.checked ? void askNotify().then((ok) => ok || toast('The browser does not allow notifications from this page', true)) : patchSettings({ notify: false }))} />
        </label>
        <fieldset>
          <legend>Workspace</legend>
          <p className="pair-note">Layouts, drawings, notes, watchlists, scripts and settings, in one file.</p>
          <span className="cw-row">
            <button type="button" className="run-btn ghost" onClick={() => download(`chart-workspace-${new Date().toISOString().slice(0, 10)}.json`, new Blob([exportWorkspace()], { type: 'application/json' }))}>Export</button>
            <button type="button" className="run-btn ghost" onClick={() => file.current?.click()}>Import…</button>
            <input ref={file} type="file" accept="application/json,.json" hidden onChange={async (e) => {
              const f = e.target.files?.[0]
              e.target.value = ''
              if (!f || !window.confirm('Replace the layouts, drawings, watchlists, scripts and settings here with those of the file?')) return
              try {
                importWorkspace(await f.text())
                toast('Workspace imported')
              } catch (err) {
                toast(errText(err), true)
              }
            }} />
          </span>
        </fieldset>
      </div>
    </Modal>
  )
}

export function GotoDialog() {
  const c = activeCell()
  const info = useInfo(c.id)
  const tz = useStore(workspace, (s) => s.settings.tz)
  const day = isIntraday(c.interval)
  const [at, setAt] = useState('')
  const [busy, setBusy] = useState(false)
  const go = async () => {
    const m = /^(\d+)-(\d+)-(\d+)(?:T(\d+):(\d+))?/.exec(at)
    if (!m) return
    const zone = day ? displayZone(tz, info.timezone) : info.timezone
    const t = fromLocal(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] ?? 0), Number(m[5] ?? 0), zone)
    setBusy(true)
    const s = seriesOf(c.id, c.interval)
    await s.loadTo(t)
    if (s.bars.length && s.bars[0].t > t) toast(`This market's ${c.interval} candles start on ${new Date(s.bars[0].t).toLocaleDateString()}`)
    session.set({ focus: { t: Math.max(t, s.bars[0]?.t ?? t) }, dialog: null })
  }
  return (
    <Modal title="Go to" onClose={close}>
      <form className="cw-row" onSubmit={(e) => { e.preventDefault(); void go() }}>
        <input autoFocus className="trade-input" type={day ? 'datetime-local' : 'date'} value={at} aria-label="Date" onChange={(e) => setAt(e.target.value)} />
        <button type="submit" className="run-btn" disabled={busy || !at}>{busy ? 'Loading…' : 'Go'}</button>
      </form>
    </Modal>
  )
}

const KEYS: [string, [string, string][]][] = [
  ['Chart', [
    ['any letter, Ctrl+K', 'search a symbol'], ['any digit', 'change the interval'], ['/', 'indicators'],
    ['wheel', 'zoom'], ['Shift+wheel', 'scroll'], ['drag an axis', 'stretch the scale'], ['double-click an axis', 'reset it'],
    ['← →', 'scroll'], ['+ −', 'zoom'], ['Alt+R', 'reset the view'], ['Alt+G', 'go to a date'],
    ['double-click', 'one chart alone, or its layout again'], ['Alt+1…8', 'go to that chart'], ['Shift+drag', 'measure'],
  ]],
  ['Drawings', [
    ['Alt+T', 'trend line'], ['Alt+H', 'horizontal line'], ['Alt+V', 'vertical line'], ['Alt+F', 'Fib retracement'],
    ['Ctrl', 'magnet, while held'], ['Shift', 'steps of 45°, while held'], ['Ctrl+Z, Ctrl+Shift+Z', 'undo, redo'],
    ['Ctrl+C, Ctrl+V', 'copy, paste'], ['Del', 'remove'], ['Esc', 'leave the tool'], ['Ctrl+Alt+H', 'hide all'],
  ]],
  ['Panels', [
    ['Alt+A', 'new alert'], ['Alt+W', 'watchlist'], ['Alt+D', 'order book'], ['Alt+N', 'notes'], ['Alt+O', 'objects'],
    ['Alt+B', 'strategy tester'], ['Alt+E', 'Pine editor'], ['Alt+S', 'screener'], ['Alt+P', 'save a picture'],
  ]],
  ['Replay', [['Space', 'play, pause'], ['Shift+→', 'one candle on'], ['Shift+←', 'one candle back']]],
]

export function ShortcutsDialog() {
  return (
    <Modal title="Shortcuts" onClose={close} wide>
      <div className="cw-keys">
        {KEYS.map(([g, list]) => (
          <div key={g}>
            <h4>{g}</h4>
            {list.map(([k, what]) => <div key={k}><kbd>{k}</kbd><span>{what}</span></div>)}
          </div>
        ))}
      </div>
    </Modal>
  )
}
