import { useEffect } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { loadAlerts } from '../chart/alerts'
import { activeEngine, engines } from '../chart/bench'
import { parseLayout } from '../chart/layouts'
import { backReplay, setPlaying, stepReplay, stopReplay } from '../chart/replay'
import { clamp } from '../chart/util'
import {
  activeCell, copyDrawing, marketIdOf, openMarket, pasteDrawing, patchActive, patchLayout, patchSettings, pullWorkspace,
  redoDrawing, removeDrawing, session, undoDrawing, workspace, type PanelKey,
} from '../chart/workspace'
import { AlertDialog } from '../components/chart/AlertDialog'
import { ChartGrid } from '../components/chart/ChartGrid'
import { DrawingBar } from '../components/chart/DrawingBar'
import { DrawingDialog } from '../components/chart/DrawingDialog'
import { IntradayDialog } from '../components/chart/IntradayDialog'
import { EditorDialog } from '../components/chart/EditorDialog'
import { IndicatorDialog, IndicatorsDialog } from '../components/chart/IndicatorDialogs'
import { AlertsPanel, DepthPanel, NewsPanel, NotesPanel, ObjectsPanel } from '../components/chart/Panels'
import { RangeBar } from '../components/chart/RangeBar'
import { PaperBar } from '../components/chart/PaperBar'
import { ReplayBar } from '../components/chart/ReplayBar'
import { IntervalDialog, SearchDialog } from '../components/chart/SearchDialogs'
import { GotoDialog, SettingsDialog, ShortcutsDialog } from '../components/chart/SmallDialogs'
import { StrategyPanel } from '../components/chart/StrategyPanel'
import { Toast } from '../components/chart/Toast'
import { ToolRail } from '../components/chart/ToolRail'
import { snapshot, TopBar } from '../components/chart/TopBar'
import { IconBtn } from '../components/chart/ui'
import { Watchlist } from '../components/chart/Watchlist'
import { useStore } from '../lib/tinyStore'
import '../components/chart/workspace.css'

const PANELS: { key: PanelKey; icon: string; label: string }[] = [
  { key: 'watchlist', icon: 'list', label: 'Watchlist (Alt+W)' },
  { key: 'depth', icon: 'book', label: 'Order book (Alt+D)' },
  { key: 'alerts', icon: 'bell', label: 'Alerts' },
  { key: 'notes', icon: 'note', label: 'Notes (Alt+N)' },
  { key: 'news', icon: 'news', label: 'News of this market' },
  { key: 'objects', icon: 'tree', label: 'Objects (Alt+O)' },
]

const togglePanel = (k: PanelKey) => patchSettings({ panel: workspace.get().settings.panel === k ? null : k })

/** The keys of the chart page. True when the key meant something. */
function onKey(e: KeyboardEvent, go: (path: string) => void): boolean {
  const s = session.get()
  const el = e.target as HTMLElement
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable
  if (e.key === 'Escape') {
    if (s.dialog) session.set({ dialog: null })
    else if (activeEngine()?.cancel()) return true
    else if (s.tool) session.set({ tool: null })
    else if (s.picking) s.replay ? session.set({ picking: false }) : stopReplay()
    else if (s.selected) session.set({ selected: null })
    else if (s.maximized !== null) session.set({ maximized: null })
    else return false
    return true
  }
  const mod = e.ctrlKey || e.metaKey
  if (mod && !e.altKey && e.key.toLowerCase() === 'k') {
    session.set({ dialog: { k: 'search', text: '', mode: 'open' } })
    return true
  }
  if (s.dialog || typing) return false
  const { layout, settings } = workspace.get()
  const market = activeCell().id
  const engine = activeEngine()

  if (mod && e.altKey) {
    if (e.code !== 'KeyH') return false
    patchSettings({ hideDrawings: !settings.hideDrawings })
    return true
  }
  if (mod) {
    switch (e.key.toLowerCase()) {
      case 'z': (e.shiftKey ? redoDrawing : undoDrawing)(); return true
      case 'y': redoDrawing(); return true
      case 'c':
        if (!s.selected || String(window.getSelection() ?? '')) return false
        copyDrawing(market, s.selected)
        return true
      case 'v': pasteDrawing(market); return true
      default: return false
    }
  }
  if (e.altKey) {
    // by the key's place: Alt with a letter types a sign on some keyboards
    const tool = { KeyT: 'trend', KeyH: 'hline', KeyV: 'vline', KeyF: 'fib' }[e.code]
    if (tool) session.set({ tool, selected: null })
    else if (/^Digit[1-8]$/.test(e.code)) {
      const i = Number(e.code.slice(5)) - 1
      if (i >= parseLayout(layout.layout).count) return false
      patchLayout({ active: i })
      if (s.maximized !== null) session.set({ maximized: i })
    } else {
      switch (e.code) {
        case 'KeyA': session.set({ dialog: { k: 'alert', market, price: null } }); break
        case 'KeyB': session.set({ bottom: s.bottom ? null : 'strategy' }); break
        case 'KeyD': togglePanel('depth'); break
        case 'KeyE': session.set({ dialog: { k: 'editor', id: null } }); break
        case 'KeyG': session.set({ dialog: { k: 'goto' } }); break
        case 'KeyN': togglePanel('notes'); break
        case 'KeyO': togglePanel('objects'); break
        case 'KeyP': void snapshot(); break
        case 'KeyR': engine?.resetView(); break
        case 'KeyS': go('/screener'); break
        case 'KeyW': togglePanel('watchlist'); break
        default: return false
      }
    }
    return true
  }
  switch (e.key) {
    case 'Delete':
    case 'Backspace':
      if (!s.selected) return false
      if (!settings.lockDrawings) removeDrawing(market, s.selected)
      return true
    case 'ArrowLeft':
      if (e.shiftKey && s.replay) backReplay()
      else engine?.pan(-5)
      return true
    case 'ArrowRight':
      if (e.shiftKey && s.replay) stepReplay()
      else engine?.pan(5)
      return true
    case '+': case '=': engine?.zoom(1.2); return true
    case '-': engine?.zoom(1 / 1.2); return true
    case ' ':
      if (!s.replay || el.tagName === 'BUTTON') return false
      setPlaying(!s.replay.playing)
      return true
    case '?': session.set({ dialog: { k: 'shortcuts' } }); return true
    case '/': session.set({ dialog: { k: 'indicators' } }); return true
  }
  if (/^[1-9]$/.test(e.key)) session.set({ dialog: { k: 'interval', text: e.key } })
  else if (/^[a-zA-Z]$/.test(e.key)) session.set({ dialog: { k: 'search', text: e.key.toUpperCase(), mode: 'open' } })
  else return false
  return true
}

export function Chart() {
  const settings = useStore(workspace, (s) => s.settings)
  const bottom = useStore(session, (s) => s.bottom)
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()

  useEffect(() => {
    void pullWorkspace()
    void loadAlerts()
    // charts of a replay left running would go on without anyone watching
    return () => {
      stopReplay()
      session.set({ tool: null, selected: null, dialog: null, focus: null })
    }
  }, [])

  // /chart?id=IDX:BBCA&interval=1d, or the group and symbol of the other pages
  useEffect(() => {
    const id = params.get('id') ?? (params.get('symbol') ? marketIdOf(params.get('group') ?? '', params.get('symbol') ?? '') : null)
    if (!id) return
    const interval = params.get('interval')
    void pullWorkspace().then(() => {
      openMarket(id)
      if (interval) patchActive({ interval })
    })
    setParams({}, { replace: true })
  }, [params, setParams])

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (!e.defaultPrevented && onKey(e, navigate)) e.preventDefault()
    }
    window.addEventListener('keydown', down)
    return () => window.removeEventListener('keydown', down)
  }, [navigate])

  const resize = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = e.currentTarget
    const [x, w] = [e.clientX, settings.panelW]
    el.setPointerCapture(e.pointerId)
    const move = (ev: PointerEvent) => patchSettings({ panelW: clamp(w + x - ev.clientX, 240, 560) })
    const up = () => {
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      for (const g of engines.values()) g.invalidate()
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
  }

  return (
    <div className="cw">
      <TopBar />
      <div className="cw-mid">
        {settings.rail && <ToolRail />}
        <div className="cw-center">
          <div className="cw-stage">
            <ChartGrid />
            <DrawingBar />
          </div>
          <ReplayBar />
          <PaperBar />
          <RangeBar />
          {bottom === 'strategy' && <StrategyPanel />}
        </div>
        {settings.panel && (
          <aside className="cw-side" style={{ width: settings.panelW }}>
            <div className="cw-side-grip" onPointerDown={resize} />
            {settings.panel === 'watchlist' && <Watchlist />}
            {settings.panel === 'depth' && <DepthPanel />}
            {settings.panel === 'alerts' && <AlertsPanel />}
            {settings.panel === 'notes' && <NotesPanel />}
            {settings.panel === 'news' && <NewsPanel />}
            {settings.panel === 'objects' && <ObjectsPanel />}
          </aside>
        )}
        <div className="cw-rail right" role="toolbar" aria-label="Panels" aria-orientation="vertical">
          {PANELS.map((p) => <IconBtn key={p.key} icon={p.icon} label={p.label} on={settings.panel === p.key} onClick={() => togglePanel(p.key)} />)}
        </div>
      </div>
      <Dialogs />
      <Toast />
    </div>
  )
}

function Dialogs() {
  const d = useStore(session, (s) => s.dialog)
  switch (d?.k) {
    case 'search': return <SearchDialog text={d.text} mode={d.mode} />
    case 'interval': return <IntervalDialog text={d.text} />
    case 'indicators': return <IndicatorsDialog />
    case 'indicator': return <IndicatorDialog cell={d.cell} id={d.uid} />
    case 'drawing': return <DrawingDialog market={d.market} id={d.id} />
    case 'editor': return <EditorDialog id={d.id} source={d.source} />
    case 'alert': return <AlertDialog key={d.id} market={d.market} price={d.price} id={d.id} drawing={d.drawing} />
    case 'intraday': return <IntradayDialog market={d.market} t={d.t} />
    case 'settings': return <SettingsDialog />
    case 'goto': return <GotoDialog />
    case 'shortcuts': return <ShortcutsDialog />
    default: return null
  }
}
