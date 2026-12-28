import { useState, type CSSProperties } from 'react'
import { compareColor, type ChartEngine, type Computed } from '../../chart/engine'
import { socket, type Series } from '../../chart/feed'
import { intervalLabel } from '../../chart/interval'
import { plotAs } from '../../chart/placed'
import { indicatorTitle } from '../../chart/registry'
import type { CellConf, MarketInfo } from '../../chart/types'
import { fmtDec, fmtShort } from '../../chart/util'
import {
  FLAGS, patchCell, patchIndicator, removeIndicator, session, workspace,
} from '../../chart/workspace'
import { useStore } from '../../lib/tinyStore'
import { IconBtn, MenuList, pctClass, Popover } from './ui'

/** What the chart shows, in words, over its upper left corner: the candle
 *  under the crosshair (else the newest) and each indicator's values there. */
export function Legend({ bg, index, engine, info, series, conf }: {
  bg: string; index: number; engine: ChartEngine; info: MarketInfo; series: Series; conf: CellConf
}) {
  const flag = useStore(workspace, (s) => s.lists.flags[conf.id])
  const replaying = useStore(session, (s) => s.replay?.id === conf.id)
  const [open, setOpen] = useState(true)
  const i = engine.readIdx()
  const b = engine.bars[i]
  const prev = engine.bars[i - 1]
  const dec = info.decimals
  const chg = b ? b.c - (prev?.c ?? b.o) : 0
  const pct = b ? (chg / (prev?.c ?? b.o)) * 100 : 0
  const rects = engine.paneRects()
  const overlays = engine.computed.filter((x) => !rects.some((r) => r.uid === x.conf.uid))

  return (
    <div className="cw-legends" style={{ '--cw-bg': bg } as CSSProperties}>
      <div className="cw-legend" style={{ top: 6 }}>
        <div className="cw-legend-head">
          {flag && <span className="cw-flag" style={{ background: FLAGS[flag] }} />}
          <button type="button" className="cw-legend-sym" title="Change symbol (Ctrl+K)" onClick={() => session.set({ dialog: { k: 'search', text: '', mode: 'open' } })}>
            {info.code}
          </button>
          <span className="cw-legend-sub">
            {info.name !== info.code ? `${info.name} · ` : ''}{intervalLabel(conf.interval)} · {info.exchange}{series.hours === 'rth' ? ' · RTH' : series.hours === 'ext' && info.type !== 'index' ? ' · ETH' : ''}
          </span>
          {replaying ? (
            <span className="cw-badge warn">Replay</span>
          ) : info.delay_secs > 0 ? (
            <span className="cw-badge" title="The source gives this market's prices late">{Math.round(info.delay_secs / 60)} min late</span>
          ) : info.live && socket.up ? (
            <span className="cw-badge live">Live</span>
          ) : null}
          {conf.type === 'renko' && <span className="cw-badge">Brick {fmtDec(engine.renkoSize, dec)}</span>}
        </div>
        {b && (
          <div className="cw-legend-ohlc">
            {(['o', 'h', 'l', 'c'] as const).map((k) => (
              <span key={k}>
                <i>{k.toUpperCase()}</i>
                <b className={pctClass(b.c - b.o)}>{fmtDec(b[k], dec)}</b>
              </span>
            ))}
            <span className={pctClass(chg)}>
              {chg >= 0 ? '+' : ''}{fmtDec(chg, dec)} ({pct >= 0 ? '+' : ''}{pct.toFixed(2)}%)
            </span>
            {b.v > 0 && <span><i>Vol</i><b>{fmtShort(b.v)}</b></span>}
          </div>
        )}
        {conf.compare.map((id, k) => (
          <div key={id} className="cw-legend-row">
            <span className="cw-dot" style={{ background: compareColor(k) }} />
            {id}
            <span className="cw-legend-btns">
              <IconBtn icon="x" size={12} label={`Remove ${id}`} onClick={() => patchCell(index, { compare: conf.compare.filter((x) => x !== id) })} />
            </span>
          </div>
        ))}
        {open && overlays.map((x) => <Row key={x.conf.uid} index={index} x={x} at={i} engine={engine} pane="main" />)}
        {overlays.length > 0 && (
          <button type="button" className="cw-legend-fold" title={open ? 'Fold the indicators' : 'Show the indicators'} onClick={() => setOpen(!open)}>
            {open ? '⌃' : `⌄ ${overlays.length}`}
          </button>
        )}
      </div>
      {rects.slice(1).map((r) => {
        const x = engine.computed.find((c) => c.conf.uid === r.uid)
        return x ? (
          <div key={r.uid} className="cw-legend" style={{ top: r.top + 4 }}>
            <Row index={index} x={x} at={i} engine={engine} pane={r.uid} />
          </div>
        ) : null
      })}
      {series.loading && series.bars.length > 0 && <div className="cw-loading">Loading history…</div>}
    </div>
  )
}

function Row({ index, x, at, engine, pane }: { index: number; x: Computed; at: number; engine: ChartEngine; pane: string }) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const { conf, def, res, error } = x
  const hidden = engine.isHidden(conf)
  const off = new Set(conf.off)
  const loading = !!res && res.needs.length > 0
  const source = def?.source
  const edit = () => session.set({ dialog: { k: 'indicator', cell: index, uid: conf.uid } })
  const move = (by: number) => {
    const list = workspace.get().layout.cells[index].indicators.slice()
    const from = list.findIndex((c) => c.uid === conf.uid)
    const to = from + by
    if (to < 0 || to >= list.length) return
    ;[list[from], list[to]] = [list[to], list[from]]
    patchCell(index, { indicators: list })
  }
  return (
    <div className={`cw-legend-row${hidden ? ' hid' : ''}`} onDoubleClick={edit}>
      <span className="cw-legend-name">{indicatorTitle(conf, def)}</span>
      {!hidden && res && def?.script?.plots.map((d, k) => {
        const s = res.plots[k]
        const p = plotAs(d, s)
        const v = s?.values[at - p.offset]
        if (!p.visible || off.has(p.id) || v === undefined || Number.isNaN(v)) return null
        const color = conf.colors?.[p.id] ?? s.colors?.[at - p.offset] ?? p.color ?? undefined
        return <span key={p.id} title={p.title} style={{ color }}>{engine.fmtValue(pane, v)}</span>
      })}
      {loading && <span className="cw-dim">loading other series…</span>}
      {!hidden && x.note && <span className="cw-dim">{x.note}</span>}
      {error && <span className="cw-err" title={error}>⚠ {error.split('\n')[0]}</span>}
      <span className="cw-legend-btns">
        <IconBtn icon={conf.hidden ? 'eyeoff' : 'eye'} size={13} label={conf.hidden ? 'Show' : 'Hide'} onClick={() => patchIndicator(index, conf.uid, { hidden: !conf.hidden })} />
        <IconBtn icon="gear" size={13} label="Settings" onClick={edit} />
        {source && (
          <IconBtn icon="code" size={13} label="Pine source" onClick={() => session.set({
            dialog: conf.kind.startsWith('user:') ? { k: 'editor', id: conf.kind.slice(5) } : { k: 'editor', id: null, source },
          })} />
        )}
        <IconBtn icon="x" size={13} label="Remove" onClick={() => removeIndicator(index, conf.uid)} />
        <IconBtn icon="dots" size={13} label="More" onClick={(e) => setMenu({ x: e.clientX, y: e.clientY })} />
      </span>
      {menu && (
        <Popover x={menu.x} y={menu.y} onClose={() => setMenu(null)}>
          <MenuList close={() => setMenu(null)} items={[
            { label: 'Move up', run: () => move(-1) },
            { label: 'Move down', run: () => move(1) },
            { sep: true },
            { label: 'Behind the candles', on: conf.behind, disabled: pane !== 'main', run: () => patchIndicator(index, conf.uid, { behind: !conf.behind }) },
            { label: 'Leave out of auto scale', on: conf.noScale, disabled: pane !== 'main', run: () => patchIndicator(index, conf.uid, { noScale: !conf.noScale }) },
            { label: `Hide on ${workspace.get().layout.cells[index].interval}`, run: () => patchIndicator(index, conf.uid, { hideOn: [...(conf.hideOn ?? []), workspace.get().layout.cells[index].interval] }) },
          ]} />
        </Popover>
      )}
    </div>
  )
}
