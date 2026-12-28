import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { BOARDS, treemap, type HeatBoard, type HeatItem } from '../chart/boards'
import { fmtShort } from '../chart/util'
import { workspace } from '../chart/workspace'
import { errText, pctClass } from '../components/chart/ui'
import { priceDecimals } from '../components/chart/Watchlist'
import { getJson } from '../lib/api'
import { useStore } from '../lib/tinyStore'
import '../components/chart.css'
import '../components/chart/workspace.css'

type Size = 'cap' | 'value_traded' | 'same'
type Tint = 'change_pct' | 'ytd_pct'

const rgb = (hex: string) => {
  const n = parseInt(hex.slice(1, 7), 16)
  return [n >> 16, (n >> 8) & 255, n & 255]
}
/** From neutral grey towards the rising or falling colour, full at `most`. */
function tint(v: number | null, most: number, up: string, down: string, light: boolean): string {
  const base = light ? [214, 212, 206] : [56, 56, 53]
  if (v === null) return `rgb(${base.join(',')})`
  const to = rgb(v >= 0 ? up : down)
  const k = Math.min(1, Math.abs(v) / most) * 0.85
  return `rgb(${base.map((b, i) => Math.round(b + (to[i] - b) * k)).join(',')})`
}

const HEAD = 16

export function Heatmap() {
  const [params, setParams] = useSearchParams()
  const board = params.get('board') ?? 'us'
  const [data, setData] = useState<HeatBoard | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [size, setSize] = useState<Size>('cap')
  const [by, setBy] = useState<Tint>('change_pct')
  const [table, setTable] = useState(false)
  const [tip, setTip] = useState<{ x: number; y: number; it: HeatItem } | null>(null)
  const [dim, setDim] = useState({ w: 0, h: 0 })
  const settings = useStore(workspace, (s) => s.settings)
  const box = useRef<HTMLDivElement>(null)
  const navigate = useNavigate()

  useEffect(() => {
    let on = true
    setData(null)
    const load = () =>
      getJson<HeatBoard>(`/api/heatmap?board=${board}`)
        .then((d) => { if (on) { setData(d); setErr(null) } })
        .catch((e) => on && setErr(errText(e)))
    void load()
    const t = setInterval(load, 60_000)
    return () => {
      on = false
      clearInterval(t)
    }
  }, [board])

  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const o = new ResizeObserver(() => setDim({ w: el.clientWidth, h: el.clientHeight }))
    o.observe(el)
    return () => o.disconnect()
  }, [table])

  const sizeOf = useMemo(() => (i: HeatItem) => (size === 'same' ? 1 : (i[size] ?? 0)), [size])
  const groups = useMemo(() => {
    const m = new Map<string, HeatItem[]>()
    for (const i of data?.items ?? []) {
      const k = i.sector || 'Others'
      m.set(k, [...(m.get(k) ?? []), i])
    }
    const list = [...m].map(([name, items]) => {
      items.sort((a, b) => sizeOf(b) - sizeOf(a))
      return { name, items, total: items.reduce((s, i) => s + sizeOf(i), 0) }
    })
    return list.sort((a, b) => b.total - a.total)
  }, [data, sizeOf])
  const cells = useMemo(
    () => treemap(groups, (g) => g.total, 0, 0, dim.w, dim.h).map((g) => {
      const head = groups.length > 1 && g.h > 40 && g.w > 50 ? HEAD : 0
      return { ...g, head, tiles: treemap(g.item.items, sizeOf, g.x + 1, g.y + head + 1, g.w - 2, g.h - head - 2) }
    }),
    [groups, sizeOf, dim],
  )
  const most = by === 'change_pct' ? (board === 'crypto' ? 8 : 3) : 40
  const open = (i: HeatItem) => navigate(`/chart?id=${encodeURIComponent(i.id)}`)
  const pc = (v: number | null) => (v === null ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(2)}%`)
  const scale = [-1, -0.66, -0.33, 0, 0.33, 0.66, 1]

  return (
    <div className="cw-page">
      <h1 className="page-title">Heatmap</h1>
      <div className="cw-row wrap cw-filters">
        <span className="seg">
          {BOARDS.map((b) => <button key={b.key} className={b.key === board ? 'active' : ''} onClick={() => setParams({ board: b.key }, { replace: true })}>{b.label}</button>)}
        </span>
        <select className="trade-input" aria-label="Tile size" value={size} onChange={(e) => setSize(e.target.value as Size)}>
          <option value="cap">Size: market value</option><option value="value_traded">Size: money traded</option><option value="same">All the same size</option>
        </select>
        <select className="trade-input" aria-label="Colour" value={by} onChange={(e) => setBy(e.target.value as Tint)}>
          <option value="change_pct">Colour: today</option><option value="ytd_pct">Colour: this year</option>
        </select>
        <button type="button" className="run-btn ghost" onClick={() => setTable(!table)}>{table ? 'Show the map' : 'Show a table'}</button>
        <span className="cw-grow" />
        <span className="cw-scale" aria-hidden="true">
          {scale.map((k) => <i key={k} style={{ background: tint(k * most, most, settings.up, settings.down, settings.theme === 'light') }}>{k * most > 0 ? '+' : ''}{Math.round(k * most * 10) / 10}%</i>)}
        </span>
      </div>
      {err && <div className="cw-err cw-pad">{data ? 'Not refreshed' : 'The board could not be read'}: {err}</div>}
      {data && data.items.length === 0 && <div className="empty">The source returned no markets for this board.</div>}
      {table ? (
        <div className="card cw-tall">
          <table className="table cw-table">
            <thead><tr><th>Symbol</th><th>Name</th><th>Sector</th><th className="num">Price</th><th className="num">Today</th><th className="num">This year</th><th className="num">Market value</th><th className="num">Traded</th><th className="num">P/E</th><th className="num">P/B</th></tr></thead>
            <tbody>
              {data?.items.map((i) => (
                <tr key={i.id} className="clickable-row" onClick={() => open(i)}>
                  <td><b>{i.code}</b></td><td>{i.name}</td><td>{i.sector}</td><td className="num">{i.price ?? '—'}</td>
                  <td className={`num ${pctClass(i.change_pct)}`}>{pc(i.change_pct)}</td><td className={`num ${pctClass(i.ytd_pct)}`}>{pc(i.ytd_pct)}</td>
                  <td className="num">{i.cap ? fmtShort(i.cap) : '—'}</td><td className="num">{i.value_traded ? fmtShort(i.value_traded) : '—'}</td><td className="num">{i.pe?.toFixed(1) ?? '—'}</td><td className="num">{i.pb?.toFixed(2) ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div ref={box} className="cw-heat" onPointerLeave={() => setTip(null)}>
          {!data && !err && <div className="empty cw-pad">Loading the board…</div>}
          {cells.map((g) => (
            <div key={g.item.name}>
              {g.head > 0 && <div className="cw-heat-head" style={{ left: g.x + 3, top: g.y, width: g.w - 6 }}>{g.item.name}</div>}
              {g.tiles.map((t) => {
                const v = t.item[by]
                const font = Math.min(26, Math.max(9, Math.sqrt(t.w * t.h) / 5.5))
                const fits = t.w > t.item.code.length * font * 0.68 && t.h > font * 1.3
                return (
                  <button
                    key={t.item.id} type="button" className="cw-heat-tile" aria-label={`${t.item.name} ${pc(v)}`}
                    style={{ left: t.x + 1, top: t.y + 1, width: Math.max(0, t.w - 2), height: Math.max(0, t.h - 2), background: tint(v, most, settings.up, settings.down, settings.theme === 'light') }}
                    onClick={() => open(t.item)} onPointerMove={(e) => setTip({ x: e.clientX, y: e.clientY, it: t.item })}
                  >
                    {fits && <b style={{ fontSize: font }}>{t.item.code}</b>}
                    {fits && t.h > font * 2.6 && t.w > font * 3.4 && <span style={{ fontSize: Math.max(9, font * 0.68) }}>{pc(v)}</span>}
                  </button>
                )
              })}
            </div>
          ))}
        </div>
      )}
      {data && <p className="pair-note">{data.items.length} markets · {data.source} · {new Date(data.ts).toLocaleTimeString()} · click one to open its chart</p>}
      {tip && !table && (
        <div className="cw-tip" style={{ left: Math.min(tip.x + 14, window.innerWidth - 230), top: Math.min(tip.y + 14, window.innerHeight - 170) }}>
          <b>{tip.it.code}</b> {tip.it.name}
          <dl>
            <dt>Price</dt><dd>{tip.it.price === null ? '—' : tip.it.price.toLocaleString('en-US', { maximumFractionDigits: priceDecimals(tip.it.price) })}</dd>
            <dt>Today</dt><dd className={pctClass(tip.it.change_pct)}>{pc(tip.it.change_pct)}</dd>
            <dt>This year</dt><dd className={pctClass(tip.it.ytd_pct)}>{pc(tip.it.ytd_pct)}</dd>
            {tip.it.cap ? <><dt>Market value</dt><dd>{fmtShort(tip.it.cap)}</dd></> : null}
            {tip.it.value_traded ? <><dt>Traded</dt><dd>{fmtShort(tip.it.value_traded)}</dd></> : null}
            {tip.it.pe ? <><dt>P/E</dt><dd>{tip.it.pe.toFixed(1)}</dd></> : null}
          </dl>
        </div>
      )}
    </div>
  )
}
