import { defaultStyle, toolOf } from '../../chart/drawings'
import type { Drawing, DrawingStyle, LineStyle } from '../../chart/types'
import { changeDrawing, session, workspace } from '../../chart/workspace'
import { useStore } from '../../lib/tinyStore'
import { rememberStyle } from './DrawingBar'
import { ColorField, IconBtn, Modal, NumField } from './ui'

const close = () => session.set({ dialog: null })
const local = (ms: number) => new Date(ms - new Date(ms).getTimezoneOffset() * 60_000).toISOString().slice(0, 16)

const EXTENDS = new Set(['trend', 'channel', 'fib', 'fib_ext', 'fib_channel'])
const TEXTS = new Set(['text', 'callout', 'trend', 'hline', 'hray', 'vline', 'rect', 'ray', 'arrow_up', 'arrow_down'])

export function DrawingDialog({ market, id }: { market: string; id: string }) {
  const d = useStore(workspace, (s) => s.drawings[market]?.find((x) => x.id === id))
  if (!d) return null
  const s = d.style
  const put = (next: Drawing) => changeDrawing(market, next)
  const style = (p: Partial<DrawingStyle>) => {
    const next = { ...d, style: { ...s, ...p } }
    put(next)
    rememberStyle(next)
  }
  const row = (label: string, el: React.ReactNode) => <label><span>{label}</span>{el}</label>
  const position = d.kind === 'long' || d.kind === 'short'
  const level = (i: number, p: Partial<NonNullable<DrawingStyle['levels']>[number]>) =>
    style({ levels: s.levels?.map((l, k) => (k === i ? { ...l, ...p } : l)) })
  return (
    <Modal
      title={toolOf(d.kind)?.label ?? d.kind} onClose={close}
      foot={
        <>
          <button type="button" className="run-btn ghost" onClick={() => style({ ...defaultStyle(d.kind), text: s.text })}>Defaults</button>
          <span className="cw-grow" />
          <button type="button" className="run-btn" onClick={close}>Done</button>
        </>
      }
    >
      <div className="cw-form">
        {TEXTS.has(d.kind) && row('Text', <textarea autoFocus className="trade-input" rows={2} value={s.text} onFocus={(e) => e.target.select()} onChange={(e) => style({ text: e.target.value })} />)}
        {TEXTS.has(d.kind) && row('Text size', <NumField value={s.fontSize} min={8} max={72} step={1} onChange={(fontSize) => style({ fontSize })} />)}
        {row('Colour', <ColorField value={s.color} onChange={(color) => style({ color })} />)}
        {s.fill !== 'levels' && toolOf(d.kind)?.points !== 1 && row('Background', (
          <span className="cw-row">
            <input type="checkbox" checked={s.fill !== ''} onChange={(e) => style({ fill: e.target.checked ? 'rgba(57,135,229,0.12)' : '' })} />
            {s.fill && <ColorField label="Background" value={s.fill} onChange={(fill) => style({ fill })} />}
          </span>
        ))}
        {row('Width', <NumField value={s.width} min={0.5} max={10} step={0.5} onChange={(width) => style({ width })} />)}
        {row('Line', (
          <select className="trade-input" value={s.dash} onChange={(e) => style({ dash: e.target.value as LineStyle })}>
            <option value="solid">Solid</option><option value="dashed">Dashed</option><option value="dotted">Dotted</option>
          </select>
        ))}
        {EXTENDS.has(d.kind) && row('Extend', (
          <span className="cw-row">
            <span className="cw-check"><input type="checkbox" aria-label="Extend left" checked={s.extendL} onChange={(e) => style({ extendL: e.target.checked })} /> left</span>
            <span className="cw-check"><input type="checkbox" aria-label="Extend right" checked={s.extendR} onChange={(e) => style({ extendR: e.target.checked })} /> right</span>
          </span>
        ))}
        {d.kind === 'trend' && row('Show statistics', <input type="checkbox" checked={!!s.showStats} onChange={(e) => style({ showStats: e.target.checked })} />)}
        {position && row('Account size', <NumField value={s.account ?? 10_000} min={0} onChange={(account) => style({ account })} />)}
        {position && row('Risk, % of account', <NumField value={s.risk ?? 1} min={0.01} max={100} onChange={(risk) => style({ risk })} />)}
        {d.kind === 'avwap' && row('Deviation bands', <NumField value={s.bands ?? 0} min={0} max={3} step={1} onChange={(bands) => style({ bands })} />)}
        {d.kind === 'vprange' && row('Rows', <NumField value={s.rows ?? 24} min={4} max={400} step={1} onChange={(rows) => style({ rows })} />)}
        {s.levels && (
          <fieldset>
            <legend>Levels</legend>
            <div className="cw-levels">
              {s.levels.map((l, i) => (
                <span key={i} className="cw-row">
                  <input type="checkbox" aria-label={`Level ${l.v}`} checked={l.on} onChange={(e) => level(i, { on: e.target.checked })} />
                  <NumField value={l.v} step={0.001} width={82} onChange={(v) => level(i, { v })} />
                  <ColorField value={l.color ?? s.color} onChange={(color) => level(i, { color })} />
                  <IconBtn icon="x" size={12} label={`Remove level ${l.v}`} onClick={() => style({ levels: s.levels?.filter((_, k) => k !== i) })} />
                </span>
              ))}
            </div>
            <button type="button" className="analyze-link" onClick={() => style({ levels: [...(s.levels ?? []), { v: 1.414, on: true, color: s.color }] })}>Add a level</button>
          </fieldset>
        )}
        {d.kind !== 'brush' && (
          <fieldset>
            <legend>{position ? 'Entry, target, stop' : 'Points'}</legend>
            {d.points.slice(0, position ? 3 : 8).map((p, i) => (
              <span key={i} className="cw-row">
                <span className="cw-dim cw-pt">{position ? ['Entry', 'Target', 'Stop'][i] : `#${i + 1}`}</span>
                <NumField value={Number(p.p.toPrecision(10))} width={130} onChange={(v) => put({ ...d, points: d.points.map((q, k) => (k === i ? { ...q, p: v } : q)) })} />
                {(!position || i === 0) && (
                  <input className="trade-input" type="datetime-local" aria-label={`Time of point ${i + 1}`} value={local(p.t)} onChange={(e) => {
                    const t = new Date(e.target.value).getTime()
                    if (Number.isFinite(t)) put({ ...d, points: d.points.map((q, k) => (k === i ? { ...q, t } : q)) })
                  }} />
                )}
              </span>
            ))}
          </fieldset>
        )}
      </div>
    </Modal>
  )
}
