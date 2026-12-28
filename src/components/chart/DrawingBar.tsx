import { alertable, alertStore, askLineAlert } from '../../chart/alerts'
import { toolOf } from '../../chart/drawings'
import type { Drawing, LineStyle } from '../../chart/types'
import {
  activeCell, changeDrawing, copyDrawing, pasteDrawing, patchSettings, removeDrawing, session, workspace,
} from '../../chart/workspace'
import { useStore } from '../../lib/tinyStore'
import { ColorField, IconBtn } from './ui'

/** The style as the tool's next drawing starts with it. The text is the
 *  drawing's own. */
export function rememberStyle(d: Drawing) {
  const { toolStyles } = workspace.get().settings
  const text = toolStyles[d.kind]?.text ?? (d.kind === 'text' ? 'Text' : d.kind === 'callout' ? 'Note' : '')
  patchSettings({ toolStyles: { ...toolStyles, [d.kind]: { ...d.style, text } } })
}

/** Over the charts while a drawing is selected: what is changed most. */
export function DrawingBar() {
  const market = useStore(workspace, (s) => s.layout.cells[s.layout.active].id)
  const id = useStore(session, (s) => s.selected)
  const d = useStore(workspace, (s) => s.drawings[market]?.find((x) => x.id === id))
  const belled = useStore(alertStore, (s) => s.alerts.some((a) => a.market === market && a.drawing === id))
  if (!d) return null
  const style = (p: Partial<Drawing['style']>) => {
    const next = { ...d, style: { ...d.style, ...p } }
    changeDrawing(market, next)
    rememberStyle(next)
  }
  return (
    <div className="cw-drawbar" role="toolbar" aria-label="Selected drawing">
      <span className="cw-dim">{toolOf(d.kind)?.label ?? d.kind}</span>
      <ColorField value={d.style.color} onChange={(color) => style({ color })} />
      {d.style.fill && d.style.fill !== 'levels' && <ColorField label="Background" value={d.style.fill} onChange={(fill) => style({ fill })} />}
      <select className="trade-input" value={d.style.width} title="Width" aria-label="Width" onChange={(e) => style({ width: Number(e.target.value) })}>
        {[1, 1.5, 2, 3, 4].map((w) => <option key={w} value={w}>{w} px</option>)}
      </select>
      <select className="trade-input" value={d.style.dash} title="Line" aria-label="Line" onChange={(e) => style({ dash: e.target.value as LineStyle })}>
        <option value="solid">Solid</option><option value="dashed">Dashed</option><option value="dotted">Dotted</option>
      </select>
      {alertable(d) && (
        <IconBtn icon="bell" on={belled} label={belled ? 'Edit the alert on this line' : 'New alert on this line'} onClick={() => {
          const c = activeCell()
          askLineAlert(market, d, c.interval, c.scale.log)
        }} />
      )}
      <IconBtn icon="gear" label="All settings" onClick={() => session.set({ dialog: { k: 'drawing', market, id: d.id } })} />
      <IconBtn icon="copy" label="Duplicate" onClick={() => { copyDrawing(market, d.id); pasteDrawing(market) }} />
      <IconBtn icon={d.locked ? 'lock' : 'unlock'} on={d.locked} label={d.locked ? 'Unlock' : 'Lock'} onClick={() => changeDrawing(market, { ...d, locked: !d.locked })} />
      <IconBtn icon="trash" label="Remove (Del)" onClick={() => removeDrawing(market, d.id)} />
    </div>
  )
}
