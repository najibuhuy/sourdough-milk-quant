import { useMemo, useRef } from 'react'
import { parseLayout, type Split } from '../../chart/layouts'
import { clamp } from '../../chart/util'
import { patchLayout, session, workspace } from '../../chart/workspace'
import { useStore } from '../../lib/tinyStore'
import { ChartCell } from './ChartCell'

interface Rect {
  x: number
  y: number
  w: number
  h: number
}
interface Bar {
  node: number
  i: number
  across: boolean
  at: Rect
  /** the length of the split it is in, as a share of the grid */
  span: number
}

/** Where each chart goes, in shares of the grid. Charts are placed rather
 *  than nested, so that a chart stays itself when the layout changes. */
function place(root: Split, sizes: number[][]) {
  const cells = new Map<number, Rect>()
  const bars: Bar[] = []
  const walk = (s: Split, r: Rect) => {
    if (s.chart >= 0) {
      cells.set(s.chart, r)
      return
    }
    const own = sizes[s.node]
    const share = own?.length === s.kids.length ? own : s.kids.map(() => 1 / s.kids.length)
    let at = s.across ? r.x : r.y
    s.kids.forEach((k, i) => {
      const len = share[i] * (s.across ? r.w : r.h)
      walk(k, s.across ? { ...r, x: at, w: len } : { ...r, y: at, h: len })
      at += len
      if (i < s.kids.length - 1) {
        bars.push({
          node: s.node, i, across: s.across, span: s.across ? r.w : r.h,
          at: s.across ? { x: at, y: r.y, w: 0, h: r.h } : { x: r.x, y: at, w: r.w, h: 0 },
        })
      }
    })
  }
  walk(root, { x: 0, y: 0, w: 1, h: 1 })
  return { cells, bars }
}

const pc = (v: number) => `${v * 100}%`

export function ChartGrid() {
  const layout = useStore(workspace, (s) => s.layout.layout)
  const sizes = useStore(workspace, (s) => s.layout.sizes[s.layout.layout])
  const maximized = useStore(session, (s) => s.maximized)
  const box = useRef<HTMLDivElement>(null)
  const { root, count } = useMemo(() => parseLayout(layout), [layout])
  const { cells, bars } = useMemo(() => place(root, sizes ?? []), [root, sizes])
  const alone = maximized !== null && maximized < count ? maximized : null

  const drag = (b: Bar) => (e: React.PointerEvent<HTMLDivElement>) => {
    const el = box.current
    if (!el) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    const target = e.currentTarget
    const full = b.across ? el.clientWidth : el.clientHeight
    const from = b.across ? e.clientX : e.clientY
    const kidsOf = (s: Split): number => (s.node === b.node ? s.kids.length : Math.max(0, ...s.kids.map(kidsOf)))
    const n = kidsOf(root)
    const all = (workspace.get().layout.sizes[layout] ?? []).slice()
    const start = all[b.node]?.length === n ? all[b.node] : new Array<number>(n).fill(1 / n)
    const move = (ev: PointerEvent) => {
      const pair = start[b.i] + start[b.i + 1]
      const d = ((b.across ? ev.clientX : ev.clientY) - from) / full / b.span
      const least = Math.min(0.1, pair / 2)
      const a = clamp(start[b.i] + d, least, pair - least)
      const next = start.slice()
      next[b.i] = a
      next[b.i + 1] = pair - a
      const list = all.slice()
      list[b.node] = next
      patchLayout({ sizes: { ...workspace.get().layout.sizes, [layout]: Array.from(list, (x) => x ?? []) } })
    }
    const up = () => {
      target.removeEventListener('pointermove', move)
      target.removeEventListener('pointerup', up)
      target.removeEventListener('pointercancel', up)
    }
    target.addEventListener('pointermove', move)
    target.addEventListener('pointerup', up)
    target.addEventListener('pointercancel', up)
  }

  return (
    <div ref={box} className={`cw-grid${count > 1 ? ' many' : ''}`}>
      {Array.from({ length: count }, (_, i) => {
        const r = alone === i ? { x: 0, y: 0, w: 1, h: 1 } : (cells.get(i) as Rect)
        return (
          <div
            key={i} className="cw-slot"
            style={{ left: pc(r.x), top: pc(r.y), width: pc(r.w), height: pc(r.h), display: alone !== null && alone !== i ? 'none' : undefined }}
          >
            <ChartCell index={i} />
          </div>
        )
      })}
      {alone === null && bars.map((b) => (
        <div
          key={`${b.node}.${b.i}`} className={`cw-split ${b.across ? 'v' : 'h'}`} onPointerDown={drag(b)}
          onDoubleClick={() => {
            const all = (workspace.get().layout.sizes[layout] ?? []).slice()
            all[b.node] = []
            patchLayout({ sizes: { ...workspace.get().layout.sizes, [layout]: Array.from(all, (x) => x ?? []) } })
          }}
          style={{ left: pc(b.at.x), top: pc(b.at.y), width: b.across ? undefined : pc(b.at.w), height: b.across ? pc(b.at.h) : undefined }}
        />
      ))}
    </div>
  )
}
