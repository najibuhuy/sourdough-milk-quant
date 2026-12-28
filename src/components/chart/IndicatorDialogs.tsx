import { useMemo, useState } from 'react'
import { engines, useEngine } from '../../chart/bench'
import { INTERVALS, intervalLabel } from '../../chart/interval'
import { plotAs } from '../../chart/placed'
import { allIndicators, CATEGORIES, indicatorDef, indicatorTitle, newIndicator } from '../../chart/registry'
import type { IndicatorConf, LineStyle } from '../../chart/types'
import { uid } from '../../chart/util'
import {
  activeCell, addIndicator, patchActive, patchIndicator, patchLayout, session, toast, workspace,
} from '../../chart/workspace'
import type { Color, InputDef, InputValue } from '../../pine/types'
import { useStore } from '../../lib/tinyStore'
import { ALERT_CALLS } from '../../chart/scriptAlerts'
import { askNotify } from './AlertDialog'
import { ColorField, IconBtn, Modal, NumField } from './ui'

const close = () => session.set({ dialog: null })

export function IndicatorsDialog() {
  const scripts = useStore(workspace, (s) => s.scripts)
  const templates = useStore(workspace, (s) => s.layout.templates)
  const cell = useStore(workspace, (s) => s.layout.cells[s.layout.active])
  const [q, setQ] = useState('')
  const [cat, setCat] = useState('')
  const [name, setName] = useState('')
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the list is read from the registry, which follows the scripts
  const all = useMemo(() => allIndicators(), [scripts])
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  const found = all.filter((d) => {
    const s = `${d.short} ${d.name} ${d.aliases} ${d.kind}`.toLowerCase()
    return (!cat || d.category === cat) && words.every((w) => s.includes(w))
  })
  const add = (kind: string, n: string) => {
    addIndicator(kind)
    toast(`${n} added`)
  }
  return (
    <Modal title="Indicators and strategies" onClose={close} wide="xl">
      <div className="cw-two">
        <div className="cw-cats">
          <button type="button" className={cat === '' ? 'on' : ''} onClick={() => setCat('')}>All</button>
          {CATEGORIES.map((c) => (
            <button key={c.key} type="button" className={cat === c.key ? 'on' : ''} onClick={() => setCat(c.key)}>{c.label}</button>
          ))}
          <button type="button" className={cat === 'templates' ? 'on' : ''} onClick={() => setCat('templates')}>Templates</button>
          <button type="button" className="run-btn" onClick={() => session.set({ dialog: { k: 'editor', id: null } })}>New Pine script</button>
        </div>
        {cat === 'templates' ? (
          <div className="cw-list tall">
            <form className="cw-row" onSubmit={(e) => {
              e.preventDefault()
              if (!name.trim()) return
              patchLayout({ templates: [...templates, { id: uid(), name: name.trim(), indicators: cell.indicators }] })
              setName('')
            }}>
              <input className="trade-input" placeholder={`Name this chart's ${cell.indicators.length} indicators`} value={name} onChange={(e) => setName(e.target.value)} />
              <button type="submit" className="run-btn" disabled={!name.trim() || cell.indicators.length === 0}>Save</button>
            </form>
            {templates.length === 0 && <div className="empty">A template puts a set of indicators, with their settings, on any chart.</div>}
            {templates.map((t) => (
              <div key={t.id} className="cw-hit" onClick={() => { patchActive({ indicators: t.indicators.map((c) => ({ ...c, uid: uid() })) }); close() }}>
                <b>{t.name}</b>
                <span className="cw-ell cw-dim">{t.indicators.map((c) => indicatorTitle(c, indicatorDef(c.kind))).join(', ')}</span>
                <IconBtn icon="trash" size={14} label={`Delete ${t.name}`} onClick={(e) => { e.stopPropagation(); patchLayout({ templates: templates.filter((x) => x.id !== t.id) }) }} />
              </div>
            ))}
          </div>
        ) : (
          <div>
            <input autoFocus className="trade-input cw-big" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => {
              if (e.key === 'Enter' && found[0] && !found[0].errors) add(found[0].kind, found[0].name)
            }} />
            <div className="cw-list tall">
              {found.map((d) => (
                <div key={d.kind} className="cw-hit" title={d.errors ? d.errors.map((e) => `line ${e.line}: ${e.message}`).join('\n') : undefined} onClick={() => (d.errors ? undefined : add(d.kind, d.name))}>
                  <b>{d.name}</b>
                  <span className="cw-ell cw-dim">{d.errors ? '⚠ does not compile' : d.short !== d.name ? d.short : ''}</span>
                  <span className="cw-dim">{CATEGORIES.find((c) => c.key === d.category)?.label}</span>
                  {d.source && (
                    <IconBtn icon="code" size={14} label="Open the source" onClick={(e) => {
                      e.stopPropagation()
                      session.set({ dialog: d.kind.startsWith('user:') ? { k: 'editor', id: d.kind.slice(5) } : { k: 'editor', id: null, source: d.source } })
                    }} />
                  )}
                </div>
              ))}
              {found.length === 0 && <div className="empty">{cat === 'mine' && !q ? 'Scripts you write or import appear here.' : 'Nothing found.'}</div>}
            </div>
          </div>
        )}
      </div>
    </Modal>
  )
}

const TF: [string, string][] = [
  ['', "Chart's"], ['1', '1 minute'], ['5', '5 minutes'], ['15', '15 minutes'], ['30', '30 minutes'], ['60', '1 hour'],
  ['240', '4 hours'], ['D', '1 day'], ['W', '1 week'], ['M', '1 month'],
]
const SRC = ['open', 'high', 'low', 'close', 'hl2', 'hlc3', 'ohlc4', 'hlcc4', 'volume']

const localTime = (ms: number) => {
  if (!Number.isFinite(ms)) return ''
  const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60_000)
  return d.toISOString().slice(0, 16)
}

function Input({ def, value, set }: { def: InputDef; value: InputValue; set: (v: InputValue) => void }) {
  if (def.kind === 'bool') return <input type="checkbox" checked={value === true} onChange={(e) => set(e.target.checked)} />
  if (def.kind === 'color') return <ColorField value={String(value)} onChange={set} label={def.title} />
  const choices: { value: InputValue; label: string }[] | undefined = def.options?.length
    ? def.options
    : def.kind === 'timeframe'
      ? [...TF, ...(TF.some(([v]) => v === value) ? [] : [[String(value), String(value)] as [string, string]])].map(([v, l]) => ({ value: v, label: l }))
      : def.kind === 'source' ? SRC.map((s) => ({ value: s, label: s })) : undefined
  if (choices) {
    const i = choices.findIndex((c) => c.value === value)
    return (
      <select className="trade-input" value={i} onChange={(e) => set(choices[Number(e.target.value)].value)}>
        {i < 0 && <option value={-1}>{String(value)}</option>}
        {choices.map((c, k) => <option key={k} value={k}>{c.label}</option>)}
      </select>
    )
  }
  if (def.kind === 'int' || def.kind === 'float') {
    return <NumField value={Number(value)} min={def.min} max={def.max} step={def.step ?? (def.kind === 'int' ? 1 : undefined)} onChange={(v) => set(def.kind === 'int' ? Math.round(v) : v)} width={110} />
  }
  if (def.kind === 'time') {
    return <input className="trade-input" type="datetime-local" value={localTime(Number(value))} onChange={(e) => e.target.value && set(new Date(e.target.value).getTime())} />
  }
  if (def.kind === 'text') return <textarea className="trade-input" rows={3} value={String(value)} onChange={(e) => set(e.target.value)} />
  return <input className="trade-input" value={String(value)} onChange={(e) => set(e.target.value)} placeholder={def.kind === 'symbol' ? 'BINANCE:BTCUSDT' : ''} />
}

export function IndicatorDialog({ cell, id }: { cell: number; id: string }) {
  const conf = useStore(workspace, (s) => s.layout.cells[cell]?.indicators.find((x) => x.uid === id))
  const [tab, setTab] = useState<'inputs' | 'style' | 'visible' | 'alerts'>('inputs')
  useEngine(cell)
  if (!conf) return null
  const def = indicatorDef(conf.kind)
  const script = def?.script
  const put = (p: Partial<IndicatorConf>) => patchIndicator(cell, id, p)
  const groups = new Map<string, InputDef[]>()
  for (const i of script?.inputs ?? []) groups.set(i.group ?? '', [...(groups.get(i.group ?? '') ?? []), i])
  const res = engines.get(cell)?.computed.find((x) => x.conf.uid === id)?.res
  const off = new Set(conf.off)
  const flip = (k: string) => put({ off: off.has(k) ? [...off].filter((x) => x !== k) : [...off, k] })
  // layers beyond the plots, those this script has: id, name, and the colour
  // of those that take another
  const layers: [string, string, (string | null)?][] = []
  const first = (l: (Color | undefined)[]) => l.find((c) => c) ?? null
  if (res) {
    const d = res.drawings
    res.shapes.forEach((s, i) => layers.push([s.id, s.title || `Marks ${i + 1}`, first(s.marks.map((m) => m.color))]))
    res.hlines.forEach((h, i) => layers.push([h.id, h.title || `Level ${i + 1}`, h.color]))
    res.fills.forEach((f, i) => layers.push([f.id, f.title || `Fill ${i + 1}`, first([...(f.colors ?? []), f.color])]))
    res.candles.forEach((c, i) => layers.push([c.id, c.title || `Candles ${i + 1}`]))
    if (res.bgcolor || res.bgcolorOverlay) layers.push(['bgcolor', 'Background'])
    if (d.lines.length) layers.push(['lines', 'Lines', first(d.lines.map((x) => x.color))])
    if (d.labels.length) layers.push(['labels', 'Labels', first(d.labels.map((x) => x.color))])
    if (d.boxes.length) layers.push(['boxes', 'Boxes', first(d.boxes.map((x) => x.border))])
    if (d.fills.length) layers.push(['linefills', 'Line fills', first(d.fills.map((x) => x.color))])
    if (d.polylines.length) layers.push(['polylines', 'Polylines', first(d.polylines.map((x) => x.color))])
    if (d.tables.length) layers.push(['tables', 'Tables'])
    if (res.strategy) layers.push(['trades', 'Trades on the chart'])
    layers.push(['tags', 'Values on the price axis'])
  }
  // what a script can tell of: its conditions, and its alert() calls
  const alerts: [string, string][] = (script?.alerts ?? []).map((a) => [a.title, a.message])
  if (/\balert\s*\(/.test(def?.source ?? '')) alerts.push([ALERT_CALLS, 'Whatever its alert() calls say'])
  const told = conf.alerts ?? []
  const set = (i: string, v: InputValue) => put({ inputs: { ...conf.inputs, [i]: v } })
  return (
    <Modal
      title={def?.name ?? conf.kind} onClose={close}
      foot={
        <>
          <button type="button" className="run-btn ghost" onClick={() => put({ ...newIndicator(conf.kind), uid: conf.uid, height: conf.height, colors: undefined, widths: undefined, dashes: undefined, off: undefined, hideOn: undefined, noScale: undefined, behind: undefined })}>Defaults</button>
          <span className="cw-grow" />
          <button type="button" className="run-btn" onClick={close}>Done</button>
        </>
      }
    >
      <div className="cw-tabs">
        {([['inputs', 'Inputs'], ['style', 'Style'], ['visible', 'Visibility'], ...(alerts.length ? [['alerts', 'Alerts'] as const] : [])] as const).map(([k, l]) => (
          <button key={k} type="button" className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>
        ))}
      </div>
      {tab === 'inputs' && (
        <div className="cw-form">
          {[...groups].map(([g, list]) => (
            <fieldset key={g}>
              {g && <legend>{g}</legend>}
              {list.map((i) => (
                <label key={i.id} title={i.tooltip}>
                  <span>{i.title || i.id}{i.tooltip ? ' ⓘ' : ''}</span>
                  <Input def={i} value={conf.inputs[i.id] ?? i.def} set={(v) => set(i.id, v)} />
                </label>
              ))}
            </fieldset>
          ))}
          {groups.size === 0 && <div className="empty">This one has nothing to set.</div>}
        </div>
      )}
      {tab === 'style' && (
        <div className="cw-form">
          {script?.plots.map((p, k) => plotAs(p, res?.plots[k])).filter((p) => p.visible).map((p, i) => (
            <div key={p.id} className="cw-style-row">
              <label><input type="checkbox" checked={!off.has(p.id)} onChange={() => flip(p.id)} /> {p.title || `Plot ${i + 1}`}</label>
              <ColorField value={conf.colors?.[p.id] ?? p.color ?? '#3987e5'} onChange={(c) => put({ colors: { ...conf.colors, [p.id]: c } })} />
              <select className="trade-input" aria-label="Width" value={conf.widths?.[p.id] ?? p.width} onChange={(e) => put({ widths: { ...conf.widths, [p.id]: Number(e.target.value) } })}>
                {[...new Set([1, 1.5, 2, 3, 4, p.width])].sort((a, b) => a - b).map((w) => <option key={w} value={w}>{w} px</option>)}
              </select>
              <select className="trade-input" aria-label="Line" value={conf.dashes?.[p.id] ?? 'solid'} onChange={(e) => put({ dashes: { ...conf.dashes, [p.id]: e.target.value as LineStyle } })}>
                <option value="solid">Solid</option><option value="dashed">Dashed</option><option value="dotted">Dotted</option>
              </select>
            </div>
          ))}
          {layers.map(([k, l, color]) => (
            <div key={k} className="cw-style-row">
              <label><input type="checkbox" checked={!off.has(k)} onChange={() => flip(k)} /> {l}</label>
              {color && <ColorField value={conf.colors?.[k] ?? color} onChange={(c) => put({ colors: { ...conf.colors, [k]: c } })} />}
            </div>
          ))}
          {script?.overlay && (
            <>
              <div className="cw-style-row"><label><input type="checkbox" checked={!!conf.behind} onChange={() => put({ behind: !conf.behind })} /> Behind the candles</label></div>
              <div className="cw-style-row"><label><input type="checkbox" checked={!conf.noScale} onChange={() => put({ noScale: !conf.noScale })} /> Counts for the price scale</label></div>
            </>
          )}
        </div>
      )}
      {tab === 'alerts' && (
        <div className="cw-form">
          <p className="pair-note">These need this chart to stay open, in front or in another tab: the script runs in the page. Alerts on prices and the usual indicators are watched by the server instead (Alt+A).</p>
          {alerts.map(([title, message]) => (
            <label key={title} title={message}>
              <span>{title === ALERT_CALLS ? message : title}</span>
              <input type="checkbox" checked={told.includes(title)} onChange={(e) => {
                put({ alerts: e.target.checked ? [...told, title] : told.filter((x) => x !== title) })
                if (e.target.checked) void askNotify()
              }} />
            </label>
          ))}
        </div>
      )}
      {tab === 'visible' && (
        <div className="cw-form">
          <p className="pair-note">Intervals it shows on.</p>
          <div className="cw-row wrap">
            {INTERVALS.concat((conf.hideOn ?? []).filter((x) => !INTERVALS.includes(x))).map((iv) => {
              const hid = conf.hideOn?.includes(iv)
              return (
                <label key={iv} className="cw-check">
                  <input type="checkbox" checked={!hid} onChange={() => put({ hideOn: hid ? conf.hideOn?.filter((x) => x !== iv) : [...(conf.hideOn ?? []), iv] })} />
                  {intervalLabel(iv)}
                </label>
              )
            })}
          </div>
        </div>
      )}
    </Modal>
  )
}

/** Put a script's edited source on the active chart, once. */
export function putOnChart(kind: string) {
  if (!activeCell().indicators.some((c) => c.kind === kind)) addIndicator(kind)
}
