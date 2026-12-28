import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react'
import { alertable, alertStore, askLineAlert, conditionText, deleteAlert, priceLevel, updateAlert } from '../../chart/alerts'
import { Desk, engines, tellPainted, useExtended, useInfo } from '../../chart/bench'
import { defaultStyle, toolOf } from '../../chart/drawings'
import { ChartEngine, compareColor, type EngineData, type Host, type MenuAt, type PriceLine } from '../../chart/engine'
import { seriesOf } from '../../chart/feed'
import { footprintOf, liqMapOf, openInterestOf } from '../../chart/flow'
import { dropOrder, ledger, positionOf, waitingOf } from '../../chart/ledger'
import { pairOf, recorderOf, type Channel } from '../../chart/live'
import { LIVE } from '../../chart/liveplots'
import { lookOf } from '../../chart/look'
import {
  closedBy, movePositionLevel, paper, startReplay, type PaperState,
} from '../../chart/replay'
import { indicatorDef } from '../../chart/registry'
import { checkFlow, checkScripts } from '../../chart/scriptAlerts'
import { hoursOf } from '../../chart/sessions'
import type { Bar, Drawing } from '../../chart/types'
import { fmtDec } from '../../chart/util'
import {
  changeDrawing, copyDrawing, displayZone, drawingsOf, patchCell, patchLayout,
  patchSettings, pasteDrawing, removeDrawing, session, setDrawings, toast, workspace,
} from '../../chart/workspace'
import { useStore } from '../../lib/tinyStore'
import { Legend } from './Legend'
import { errText, MenuList, Popover, type MenuItem } from './ui'

const NONE: Drawing[] = []

/** Entry, target and stop of the replay's open positions. */
function paperLines(s: PaperState, up: string, down: string): PriceLine[] {
  return s.positions.flatMap((p) => {
    const name = p.side > 0 ? 'Long' : 'Short'
    const out: PriceLine[] = [
      { id: `e:${p.id}`, kind: 'entry', price: p.entry, label: `${name} ${p.qty}`, color: '#3987e5', draggable: false },
    ]
    if (p.tp !== null) out.push({ id: `tp:${p.id}`, kind: 'tp', price: p.tp, label: 'Target', color: up, draggable: true })
    if (p.sl !== null) out.push({ id: `sl:${p.id}`, kind: 'sl', price: p.sl, label: 'Stop', color: down, draggable: true })
    return out
  })
}

export function ChartCell({ index }: { index: number }) {
  const conf = useStore(workspace, (s) => s.layout.cells[index])
  const settings = useStore(workspace, (s) => s.settings)
  const drawings = useStore(workspace, (s) => s.drawings[conf.id]) ?? NONE
  const active = useStore(workspace, (s) => s.layout.active === index)
  const tool = useStore(session, (s) => s.tool)
  const selected = useStore(session, (s) => s.selected)
  const picking = useStore(session, (s) => s.picking)
  const focus = useStore(session, (s) => s.focus)
  const btFrom = useStore(session, (s) => s.btFrom)
  const btTo = useStore(session, (s) => s.btTo)
  const clock = useStore(session, (s) => (s.replay?.id === conf.id ? s.replay.clock : null))
  const account = useStore(paper, (s) => s)
  const alerts = useStore(alertStore, (s) => s.alerts)
  const held = useStore(ledger, (s) => s.pf)
  const waiting = useStore(ledger, (s) => s.orders)
  const info = useInfo(conf.id)
  const hours = hoursOf(conf.id, conf.interval)
  const ext = useExtended(info, hours !== 'ext' && clock === null)

  const box = useRef<HTMLDivElement>(null)
  const engine = useRef<ChartEngine | null>(null)
  const [, repaint] = useReducer((x: number) => x + 1, 0)
  const [menu, setMenu] = useState<MenuAt | null>(null)

  const series = seriesOf(conf.id, conf.interval)
  const others = useMemo(
    () => conf.compare.map((id) => seriesOf(id, conf.interval)),
    // the hours chosen for either kind change what seriesOf gives
    [conf.compare, conf.interval, settings.futuresRth, settings.stocksExt],
  )

  const lines = useMemo(() => {
    const out: PriceLine[] = []
    for (const a of alerts) {
      const p = a.market === conf.id && a.active ? priceLevel(a) : null
      if (p !== null) {
        out.push({ id: `a:${a.id}`, kind: 'alert', price: p, label: a.note || conditionText(a.conditions[0]), color: settings.theme === 'light' ? '#b87a00' : '#fab219', draggable: true })
      }
    }
    if (clock !== null) out.push(...paperLines(account, settings.up, settings.down))
    else if (settings.paper) {
      const p = positionOf(held, conf.id)
      if (p) out.push({ id: 'held', kind: 'entry', price: p.avg_cost, label: `Paper: ${p.qty}`, color: '#3987e5', draggable: false })
      for (const o of waitingOf(waiting, conf.id)) {
        // a target sells at a gain: so does any limit to sell
        const good = o.side === 'buy' || o.type === 'limit'
        out.push({
          id: `o:${o.id}`, kind: 'order', price: o.price, draggable: false, color: good ? settings.up : settings.down,
          label: `Paper: ${o.reason ?? `${o.side} ${o.type}`} ${o.qty}`,
        })
      }
    }
    return out
  }, [alerts, conf.id, clock, account, held, waiting, settings.paper, settings.up, settings.down, settings.theme])

  const fills = useMemo(() => {
    if (clock === null) return []
    const open = account.positions.map((p) => ({ t: p.entryT, price: p.entry, side: p.side, text: p.side > 0 ? 'Long' : 'Short' }))
    const done = account.trades.flatMap((t) => [
      { t: t.entryT, price: t.entry, side: t.side, text: t.side > 0 ? 'Long' : 'Short' },
      { t: t.exitT, price: t.exit, side: -t.side as 1 | -1, text: `${t.pnl >= 0 ? '+' : ''}${t.pnl.toFixed(2)}` },
    ])
    return [...open, ...done]
  }, [clock, account])

  // what the engine is given, from whichever side it is asked for: a render
  // or a tick of the series
  const cut = useRef<{ src: Bar[]; rev: number; n: number; out: Bar[] } | null>(null)
  const build = useRef<() => EngineData>(null as never)
  build.current = () => {
    let bars = series.bars
    if (clock !== null) {
      const n = closedBy(bars, clock, conf.interval)
      if (!cut.current || cut.current.src !== bars || cut.current.n !== n) {
        cut.current = { src: bars, rev: series.rev, n, out: bars.slice(0, n) }
      }
      bars = cut.current.out
    }
    return {
      id: conf.id, info, interval: conf.interval, bars, rev: clock === null ? series.rev : 0,
      type: conf.type, scale: conf.scale, indicators: conf.indicators,
      compare: others.map((s, i) => ({
        id: s.id, color: compareColor(i),
        bars: clock === null ? s.bars : s.bars.slice(0, closedBy(s.bars, clock, s.interval)),
      })),
      drawings, selected, tool, toolStyle: tool ? (settings.toolStyles[tool] ?? defaultStyle(tool)) : null,
      magnet: settings.magnet, lockDrawings: settings.lockDrawings, hideDrawings: settings.hideDrawings,
      lines, tz: displayZone(settings.tz, info.timezone), look: lookOf(settings), renkoBox: settings.renkoBox,
      grid: settings.grid, highLow: settings.highLow, countdown: settings.countdown, live: clock === null,
      hours, parts: hours === 'ext' && info.type !== 'index' && conf.type !== 'renko',
      ext: ext?.session && ext.price != null ? { price: ext.price, part: ext.session } : null,
      picking, from: btFrom ?? undefined, to: btTo ?? undefined, fills, focus: active ? focus : null,
    }
  }

  // the host's methods read these, being made once with the engine
  const now = useRef({ conf, series, clock, settings, index })
  now.current = { conf, series, clock, settings, index }

  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const refresh = () => engine.current?.refresh()
    const desk = new Desk(refresh)
    const market = () => now.current.conf.id
    const each = (fn: (e: ChartEngine) => void) => {
      for (const [i, e] of engines) if (i !== index) fn(e)
    }
    const host: Host = {
      needMore: () => void now.current.series.loadMore(),
      activate: () => {
        if (workspace.get().layout.active !== index) {
          patchLayout({ active: index })
          session.set({ selected: null })
        }
      },
      drawn: (d) => {
        setDrawings(market(), [...drawingsOf(market()), d])
        const keep = now.current.settings.stayInTool || d.kind === 'brush'
        session.set({ selected: keep ? null : d.id, tool: keep ? d.kind : null })
        if (d.kind === 'text' || d.kind === 'callout') session.set({ dialog: { k: 'drawing', market: market(), id: d.id } })
      },
      changed: (d) => changeDrawing(market(), d),
      select: (id) => session.set({ selected: id }),
      edit: (id) => session.set({ dialog: { k: 'drawing', market: market(), id } }),
      menu: setMenu,
      cross: (t, price) => {
        if (!workspace.get().layout.sync.crosshair) return
        for (const [i, e] of engines) {
          if (i === index) continue
          const same = workspace.get().layout.cells[i]?.id === market()
          e.followCross(t, same ? price : null)
        }
      },
      range: (from, to) => {
        if (workspace.get().layout.sync.time) each((e) => e.followRange(from, to))
      },
      maximize: () => session.set((s) => ({ maximized: s.maximized === index ? null : index })),
      addAlert: (price) => session.set({ dialog: { k: 'alert', market: market(), price } }),
      lineMoved: (line, price) => {
        const [kind, id] = line.id.split(':')
        if (kind === 'a') {
          const a = alertStore.get().alerts.find((x) => x.id === Number(id))
          if (!a) return
          const [first, ...rest] = a.conditions
          updateAlert(a.id, { conditions: [{ ...first, value: Number(price.toPrecision(12)) }, ...rest] })
            .then(() => toast('Alert moved'))
            .catch((e) => toast(errText(e), true))
        } else if (kind === 'tp' || kind === 'sl') movePositionLevel(id, kind, price)
      },
      picked: (t) => startReplay(market(), now.current.conf.interval, t),
      paneHeights: (h) => {
        const c = workspace.get().layout.cells[index]
        patchCell(index, { indicators: c.indicators.map((x) => (h[x.uid] ? { ...x, height: h[x.uid] } : x)) })
      },
      cancelTool: () => session.set({ tool: null }),
      security: (need) => desk.get(market(), need, now.current.clock),
      footprint: (bars) => {
        const { conf: c, clock: k } = now.current
        const fp = footprintOf(c.id, c.interval, bars, refresh)
        if (!fp || k === null) return fp
        return { ...fp, bars: fp.bars.filter((b) => b.t < k) }
      },
      openInterest: () => {
        const { conf: c, clock: k } = now.current
        const pts = openInterestOf(c.id, c.interval, refresh)?.points
        if (!pts) return null
        return pts.filter((p) => k === null || p[0] < k).map((p): [number, number] => [p[0], p[1]])
      },
      live: () => {
        const { conf: c, clock: k } = now.current
        if (k !== null) return null
        const pair = pairOf(c.id)
        return { rec: recorderOf(c.id), pair: pair ? recorderOf(pair) : null, map: (w) => liqMapOf(c.id, w, refresh) }
      },
      worked: () => {
        const { conf: c, clock: k } = now.current
        const at = engine.current
        // a replay's past and Renko's bricks are not the market moving
        if (!at || k !== null || c.type === 'renko') return
        checkScripts(c.id, c.interval, at.computed, at.bars)
        checkFlow(c.id, at.computed, recorderOf(c.id))
      },
      painted: () => {
        repaint()
        tellPainted(index)
      },
    }
    const e = new ChartEngine(el, host)
    engine.current = e
    engines.set(index, e)
    e.set(build.current())
    return () => {
      desk.release()
      if (engines.get(index) === e) engines.delete(index)
      engine.current = null
      e.destroy()
    }
  }, [index])

  // not after every render: the legend's own are many and change nothing here
  useLayoutEffect(() => {
    engine.current?.set(build.current())
  }, [
    conf, settings, drawings, active, tool, selected, picking, focus, btFrom, btTo, clock, info, lines, fills, ext,
  ])

  // what the shown indicators need recorded, as text so that it only changes
  // when they do
  const wants = conf.indicators.flatMap((x) => {
    const need = LIVE[indicatorDef(x.kind)?.special ?? 'oi']
    return need ? [...need.own.map((c) => `own ${c}`), ...(need.pair ?? []).map((c) => `pair ${c}`)] : []
  }).sort().join(',')
  useEffect(() => {
    if (!wants || !(info.depth || info.perp)) return
    const stops = [...new Set(wants.split(','))].flatMap((w) => {
      const [whose, ch] = w.split(' ')
      const id = whose === 'own' ? conf.id : pairOf(conf.id)
      if (!id || (ch === 'liqs' ? !info.perp : !info.depth)) return []
      const rec = recorderOf(id)
      return [rec.use(ch as Channel), rec.subscribe(() => {
        engine.current?.refresh()
        if (document.hidden) engine.current?.work()
      })]
    })
    return () => stops.forEach((s) => s())
  }, [conf.id, wants, info.depth, info.perp])

  useEffect(() => {
    const push = () => {
      engine.current?.set(build.current())
      if (document.hidden) engine.current?.work()
    }
    const all = [series, ...others]
    const stops = all.map((s) => {
      const stop = s.subscribe(push)
      s.hold()
      return stop
    })
    push()
    return () => {
      stops.forEach((stop) => stop())
      all.forEach((s) => s.release())
    }
  }, [series, others])

  return (
    <div
      className={`cw-cell${active ? ' active' : ''}`}
      onDragOver={(e) => e.dataTransfer.types.includes('text/market') && e.preventDefault()}
      onDrop={(e) => {
        const id = e.dataTransfer.getData('text/market')
        if (id) patchCell(index, { id })
      }}
    >
      <div ref={box} className="cw-canvas" />
      {engine.current && <Legend bg={lookOf(settings).bg} index={index} engine={engine.current} info={info} series={series} conf={conf} />}
      {series.bars.length === 0 && (
        <div className="cw-cell-note">
          {series.loading ? 'Loading candles…' : series.error ? (
            <>
              <div>{series.error}</div>
              <button type="button" className="run-btn ghost" onClick={() => void series.load()}>Try again</button>
            </>
          ) : null}
        </div>
      )}
      {picking && active && series.bars.length > 0 && <div className="cw-hint">Click the candle to start the replay from · Esc to leave</div>}
      {tool && active && <div className="cw-hint">{toolOf(tool)?.label}{tool === 'path' ? ' · double-click to finish' : ''}</div>}
      {menu && (
        <Popover x={menu.x} y={menu.y} onClose={() => setMenu(null)}>
          <MenuList close={() => setMenu(null)} items={menuItems(menu, index, info.decimals)} />
        </Popover>
      )}
    </div>
  )
}

function menuItems(m: MenuAt, index: number, decimals: number): MenuItem[] {
  const w = workspace.get()
  const c = w.layout.cells[index]
  const { settings } = w
  const price = fmtDec(m.price, decimals)
  const engine = engines.get(index)
  if (m.drawing) {
    const d = m.drawing
    const put = (p: Partial<Drawing>) => changeDrawing(c.id, { ...d, ...p })
    return [
      { label: 'Settings…', run: () => session.set({ dialog: { k: 'drawing', market: c.id, id: d.id } }) },
      ...(alertable(d) ? [{ label: 'Alert on this line…', run: () => askLineAlert(c.id, d, c.interval, c.scale.log) }] : []),
      { label: d.locked ? 'Unlock' : 'Lock', run: () => put({ locked: !d.locked }) },
      { label: 'Hide', run: () => put({ hidden: true }) },
      { label: 'Copy', hint: 'Ctrl+C', run: () => copyDrawing(c.id, d.id) },
      { sep: true },
      { label: 'Bring to front', run: () => setDrawings(c.id, [...drawingsOf(c.id).filter((x) => x.id !== d.id), d]) },
      { label: 'Send to back', run: () => setDrawings(c.id, [d, ...drawingsOf(c.id).filter((x) => x.id !== d.id)]) },
      { sep: true },
      { label: 'Remove', hint: 'Del', bad: true, run: () => removeDrawing(c.id, d.id) },
    ]
  }
  if (m.line?.kind === 'alert') {
    const id = Number(m.line.id.slice(2))
    return [
      { label: 'Edit alert…', run: () => session.set({ dialog: { k: 'alert', market: c.id, price: null, id } }) },
      { label: 'Remove alert', bad: true, run: () => void deleteAlert(id).catch((e) => toast(errText(e), true)) },
    ]
  }
  if (m.line?.kind === 'order') {
    const id = Number(m.line.id.slice(2))
    return [{ label: 'Cancel this order', bad: true, run: () => void dropOrder(id).then(() => toast('Order cancelled'), (e) => toast(errText(e), true)) }]
  }
  const scale = (p: Partial<typeof c.scale>) => patchCell(index, { scale: { ...c.scale, ...p } })
  const scales: MenuItem[] = [
    { label: 'Auto scale', on: engine?.isAuto, run: () => engine?.autoScale() },
    { label: 'Logarithmic', on: c.scale.log, run: () => scale({ log: !c.scale.log }) },
    { label: 'Percent', on: c.scale.percent, run: () => scale({ percent: !c.scale.percent }) },
    { label: 'Invert scale', on: c.scale.invert, run: () => scale({ invert: !c.scale.invert }) },
  ]
  if (m.area === 'price') return scales
  return [
    { label: `Add alert at ${price}…`, hint: 'Alt+A', run: () => session.set({ dialog: { k: 'alert', market: c.id, price: m.price } }) },
    { label: `Copy price ${price}`, run: () => void navigator.clipboard?.writeText(String(Number(m.price.toFixed(decimals)))) },
    { label: 'Paste drawing', hint: 'Ctrl+V', run: () => pasteDrawing(c.id) },
    { label: 'Start replay here', run: () => startReplay(c.id, c.interval, m.t) },
    ...(c.interval === '1d' ? [{ label: 'This day by the minute…', run: () => session.set({ dialog: { k: 'intraday', market: c.id, t: m.t } }) }] : []),
    { sep: true },
    { label: 'Reset view', hint: 'Alt+R', run: () => engine?.resetView() },
    ...scales,
    { sep: true },
    { label: 'Grid', on: settings.grid, run: () => patchSettings({ grid: !settings.grid }) },
    { label: 'High and low marks', on: settings.highLow, run: () => patchSettings({ highLow: !settings.highLow }) },
    { label: 'Hide drawings', on: settings.hideDrawings, run: () => patchSettings({ hideDrawings: !settings.hideDrawings }) },
    { label: `Remove ${drawingsOf(c.id).length} drawings`, bad: true, disabled: drawingsOf(c.id).length === 0, run: () => setDrawings(c.id, []) },
    { label: `Remove ${c.indicators.length} indicators`, bad: true, disabled: c.indicators.length === 0, run: () => patchCell(index, { indicators: [] }) },
    { sep: true },
    { label: 'Chart settings…', run: () => session.set({ dialog: { k: 'settings' } }) },
  ]
}
