import { useState } from 'react'
import { TOOLS, type Tool } from '../../chart/drawings'
import { drawingsOf, patchSettings, session, setDrawings, workspace } from '../../chart/workspace'
import { useStore } from '../../lib/tinyStore'
import { IconBtn, MenuList, Popover } from './ui'

const GROUPS: [Tool['group'], string][] = [
  ['line', 'Lines'], ['fib', 'Fibonacci and Gann'], ['shape', 'Shapes'], ['measure', 'Positions and measures'], ['note', 'Text and marks'],
]

/** The drawing tools, on the left edge. Each group shows the tool last used
 *  of it; its corner opens the others. */
export function ToolRail() {
  const tool = useStore(session, (s) => s.tool)
  const settings = useStore(workspace, (s) => s.settings)
  const market = useStore(workspace, (s) => s.layout.cells[s.layout.active].id)
  const count = useStore(workspace, (s) => s.drawings[market]?.length ?? 0)
  const [last, setLast] = useState<Record<string, string>>({})
  const [open, setOpen] = useState<{ g: Tool['group']; x: number; y: number } | null>(null)
  const [wipe, setWipe] = useState<{ x: number; y: number } | null>(null)

  const take = (t: Tool) => {
    setLast({ ...last, [t.group]: t.kind })
    session.set({ tool: tool === t.kind ? null : t.kind, selected: null })
    if (settings.hideDrawings) patchSettings({ hideDrawings: false })
  }
  const star = (k: string) =>
    patchSettings({ starredTools: settings.starredTools.includes(k) ? settings.starredTools.filter((x) => x !== k) : [...settings.starredTools, k] })
  const magnetName = ['Magnet off', 'Weak magnet: near a price', 'Strong magnet: always'][settings.magnet]

  return (
    <div className="cw-rail" role="toolbar" aria-label="Drawing tools" aria-orientation="vertical">
      <IconBtn icon="cursor" label="Pointer (Esc)" on={!tool} onClick={() => session.set({ tool: null })} />
      {GROUPS.map(([g, name]) => {
        const list = TOOLS.filter((t) => t.group === g)
        const t = list.find((x) => x.kind === tool) ?? list.find((x) => x.kind === last[g]) ?? list[0]
        return (
          <div key={g} className="cw-rail-group">
            <IconBtn svg={t.icon} label={t.label} on={tool === t.kind} onClick={() => take(t)} />
            <button
              type="button" className="cw-rail-more" title={name} aria-label={name}
              onClick={(e) => {
                const r = (e.currentTarget.parentElement as HTMLElement).getBoundingClientRect()
                setOpen({ g, x: r.right + 4, y: r.top })
              }}
            />
          </div>
        )
      })}
      <i className="cw-hsep" />
      {TOOLS.filter((t) => settings.starredTools.includes(t.kind)).map((t) => (
        <IconBtn key={t.kind} svg={t.icon} label={t.label} on={tool === t.kind} onClick={() => take(t)} />
      ))}
      <i className="cw-hsep" />
      <IconBtn icon="magnet" label={magnetName} on={settings.magnet > 0} className={settings.magnet === 2 ? 'strong' : ''} onClick={() => patchSettings({ magnet: ((settings.magnet + 1) % 3) as 0 | 1 | 2 })} />
      <IconBtn icon="pin" label="Keep drawing with the same tool" on={settings.stayInTool} onClick={() => patchSettings({ stayInTool: !settings.stayInTool })} />
      <IconBtn icon={settings.lockDrawings ? 'lock' : 'unlock'} label="Lock all drawings" on={settings.lockDrawings} onClick={() => patchSettings({ lockDrawings: !settings.lockDrawings })} />
      <IconBtn icon={settings.hideDrawings ? 'eyeoff' : 'eye'} label="Hide all drawings (Ctrl+Alt+H)" on={settings.hideDrawings} onClick={() => patchSettings({ hideDrawings: !settings.hideDrawings })} />
      <IconBtn icon="trash" label="Remove drawings" disabled={count === 0} onClick={(e) => setWipe({ x: e.clientX + 12, y: e.clientY - 20 })} />
      {open && (
        <Popover x={open.x} y={open.y} onClose={() => setOpen(null)}>
          <div className="cw-menu">
            <h4>{GROUPS.find(([g]) => g === open.g)?.[1]}</h4>
            {TOOLS.filter((t) => t.group === open.g).map((t) => (
              <div key={t.kind} className="cw-iv">
                <IconBtn svg={t.icon} label={t.label} on={tool === t.kind} onClick={() => { take(t); setOpen(null) }} />
                <button type="button" onClick={() => { take(t); setOpen(null) }}>{t.label}</button>
                <IconBtn icon="star" size={13} label="Keep on the rail" on={settings.starredTools.includes(t.kind)} onClick={() => star(t.kind)} />
              </div>
            ))}
          </div>
        </Popover>
      )}
      {wipe && (
        <Popover x={wipe.x} y={wipe.y} onClose={() => setWipe(null)}>
          <MenuList close={() => setWipe(null)} items={[
            { label: `Remove all ${count} drawings on ${market}`, bad: true, run: () => { setDrawings(market, []); session.set({ selected: null }) } },
            { label: 'Show the hidden ones', disabled: !drawingsOf(market).some((d) => d.hidden), run: () => setDrawings(market, drawingsOf(market).map((d) => ({ ...d, hidden: false }))) },
          ]} />
        </Popover>
      )}
    </div>
  )
}
