import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'

/** Small parts the chart workspace's bars, panels and dialogs share. */

const ICONS: Record<string, string> = {
  search: "<circle cx='7' cy='7' r='4.5'/><path d='m10.5 10.5 3.5 3.5'/>",
  indicators: "<path d='M2 12c2 0 2.5-8 5-8s2 6 7 5'/><path d='M2 8.5h2M12 5h2' />",
  compare: "<circle cx='8' cy='8' r='6'/><path d='M8 5v6M5 8h6'/>",
  layout: "<rect x='2' y='2.5' width='12' height='11' rx='1.2'/><path d='M8 2.5v11M8 8h6'/>",
  bell: "<path d='M4 11V7.5a4 4 0 0 1 8 0V11l1.2 1.5H2.8zM6.7 14.2h2.6'/>",
  replay: "<path d='M8 4 3.5 8 8 12zM13 4 8.5 8l4.5 4z'/>",
  undo: "<path d='M5.5 3 2.5 6l3 3M2.5 6H10a3.5 3.5 0 0 1 0 7H6'/>",
  redo: "<path d='m10.5 3 3 3-3 3M13.5 6H6a3.5 3.5 0 0 0 0 7h4'/>",
  camera: "<rect x='2' y='4.5' width='12' height='8.5' rx='1.2'/><path d='M5.5 4.5 6.5 3h3l1 1.5'/><circle cx='8' cy='8.7' r='2.3'/>",
  download: "<path d='M8 2.5v7.5M5 7.2 8 10l3-2.8M3 13h10'/>",
  gear: "<circle cx='8' cy='8' r='2.2'/><path d='M8 1.8v2M8 12.2v2M1.8 8h2M12.2 8h2M3.6 3.6 5 5M11 11l1.4 1.4M12.4 3.6 11 5M5 11l-1.4 1.4'/>",
  eye: "<path d='M1.8 8S4 3.8 8 3.8 14.2 8 14.2 8 12 12.2 8 12.2 1.8 8 1.8 8z'/><circle cx='8' cy='8' r='1.8'/>",
  eyeoff: "<path d='M1.8 8S4 3.8 8 3.8 14.2 8 14.2 8 12 12.2 8 12.2 1.8 8 1.8 8zM3 13 13 3'/>",
  trash: "<path d='M3 4.5h10M6.5 4.5V3h3v1.5M4.3 4.5l.6 8.7h6.2l.6-8.7'/>",
  code: "<path d='M5.5 4.5 2 8l3.5 3.5M10.5 4.5 14 8l-3.5 3.5'/>",
  star: "<path d='m8 2.2 1.8 3.7 4 .6-2.9 2.8.7 4L8 11.4l-3.6 1.9.7-4L2.2 6.5l4-.6z'/>",
  lock: "<rect x='3.5' y='7' width='9' height='6.5' rx='1'/><path d='M5.5 7V5a2.5 2.5 0 0 1 5 0v2'/>",
  unlock: "<rect x='3.5' y='7' width='9' height='6.5' rx='1'/><path d='M5.5 7V5a2.5 2.5 0 0 1 4.8-1'/>",
  magnet: "<path d='M3 3v5a5 5 0 0 0 10 0V3h-3v5a2 2 0 0 1-4 0V3zM3 5.5h3M10 5.5h3'/>",
  pin: "<path d='M5 2.5h6M6 2.5v4L4 9h8l-2-2.5v-4M8 9v4.5'/>",
  cursor: "<path d='M8 2v4.5M8 9.5V14M2 8h4.5M9.5 8H14'/>",
  list: "<path d='M3 4h10M3 8h10M3 12h10'/>",
  book: "<path d='M2.5 3h5M2.5 6h8M2.5 9h3.5M2.5 12h10'/>",
  note: "<path d='M3 2.5h10v8L10 13.5H3zM5.5 6h5M5.5 8.5h3M10 13.5v-3h3'/>",
  tree: "<path d='M3 3h4M5 3v9.5h3M5 7.5h3'/><rect x='9' y='6' width='4.5' height='3'/><rect x='9' y='11' width='4.5' height='3'/>",
  trade: "<path d='M2 5h9.5M9 2.5 11.5 5 9 7.5M14 11H4.5M7 8.5 4.5 11 7 13.5'/>",
  news: "<path d='M2.5 3h9v10h-7.5a1.5 1.5 0 0 1-1.5-1.5zM11.5 6h2v5.5a1.5 1.5 0 0 1-1.5 1.5M4.5 5.5h5M4.5 8h5M4.5 10.5h3'/>",
  tester: "<path d='M2 13h12M3.5 11V8M6.5 11V5M9.5 11V7M12.5 11V3'/>",
  max: "<path d='M9.5 2.5h4v4M6.5 13.5h-4v-4M13.5 2.5 9.3 6.7M2.5 13.5l4.2-4.2'/>",
  play: "<path d='M4.5 3v10l8-5z' fill='currentColor'/>",
  pause: "<path d='M5 3v10M11 3v10' stroke-width='2.4'/>",
  next: "<path d='M4 3v10l6.5-5zM12.5 3v10' fill='currentColor'/>",
  prev: "<path d='M12 3v10L5.5 8zM3.5 3v10' fill='currentColor'/>",
  x: "<path d='m4 4 8 8M12 4l-8 8'/>",
  check: "<path d='m3 8.5 3.2 3.2L13 5'/>",
  plus: "<path d='M8 3v10M3 8h10'/>",
  minus: "<path d='M3 8h10'/>",
  dots: "<circle cx='3.5' cy='8' r='1' fill='currentColor'/><circle cx='8' cy='8' r='1' fill='currentColor'/><circle cx='12.5' cy='8' r='1' fill='currentColor'/>",
  help: "<circle cx='8' cy='8' r='6'/><path d='M6.2 6.3a1.9 1.9 0 1 1 2.6 1.8c-.6.2-.8.6-.8 1.2M8 11.3v.2'/>",
  copy: "<rect x='5.5' y='5.5' width='8' height='8' rx='1'/><path d='M10.5 5.5v-3h-8v8h3'/>",
}

export function Icon({ name, svg, size = 16 }: { name?: string; svg?: string; size?: number }) {
  return (
    <svg
      width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.2"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: svg ?? ICONS[name ?? ''] ?? '' }}
    />
  )
}

export function IconBtn(p: {
  icon?: string; svg?: string; label: string; on?: boolean; disabled?: boolean; size?: number
  onClick?: (e: React.MouseEvent) => void; className?: string
}) {
  return (
    <button
      type="button" className={`cw-ib${p.on ? ' on' : ''}${p.className ? ` ${p.className}` : ''}`}
      title={p.label} aria-label={p.label} aria-pressed={p.on} disabled={p.disabled} onClick={p.onClick}
    >
      <Icon name={p.icon} svg={p.svg} size={p.size} />
    </button>
  )
}

/** A dialog over the page. Esc is handled by the page, which knows what else
 *  Esc may mean. */
export function Modal({ title, onClose, children, wide, foot }: {
  title: ReactNode; onClose: () => void; children: ReactNode; wide?: boolean | 'xl'; foot?: ReactNode
}) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null
    if (!box.current?.contains(document.activeElement)) box.current?.focus()
    return () => back?.focus?.()
  }, [])
  return (
    <div className="cw-veil" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={box} tabIndex={-1} role="dialog" aria-modal="true"
        className={`cw-modal${wide === 'xl' ? ' xl' : wide ? ' wide' : ''}`}
      >
        <div className="cw-modal-head">
          <div className="cw-modal-title">{title}</div>
          <IconBtn icon="x" label="Close" onClick={onClose} />
        </div>
        <div className="cw-modal-body">{children}</div>
        {foot && <div className="cw-modal-foot">{foot}</div>}
      </div>
    </div>
  )
}

/** Something that opens at a point and closes on a click elsewhere. */
export function Popover({ x, y, onClose, children, className = '' }: {
  x: number; y: number; onClose: () => void; children: ReactNode; className?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState({ x, y })
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const { width, height } = el.getBoundingClientRect()
    setAt({
      x: Math.max(4, Math.min(x, window.innerWidth - width - 4)),
      y: Math.max(4, Math.min(y, window.innerHeight - height - 4)),
    })
  }, [x, y])
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    const down = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) close.current()
    }
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      close.current()
    }
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('keydown', key, true)
    return () => {
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('keydown', key, true)
    }
  }, [])
  return (
    <div ref={ref} className={`cw-pop ${className}`} style={{ left: at.x, top: at.y }}>
      {children}
    </div>
  )
}

/** A button whose content opens under it. */
export function Drop({ label, title, children, className = '', on }: {
  label: ReactNode; title: string; children: (close: () => void) => ReactNode; className?: string; on?: boolean
}) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
  const btn = useRef<HTMLButtonElement>(null)
  return (
    <>
      <button
        ref={btn} type="button" className={`cw-tb${on || at ? ' on' : ''} ${className}`} title={title} aria-label={title}
        aria-expanded={!!at}
        onClick={() => {
          const r = btn.current?.getBoundingClientRect()
          setAt(at || !r ? null : { x: r.left, y: r.bottom + 4 })
        }}
      >
        {label}
      </button>
      {at && (
        <Popover x={at.x} y={at.y} onClose={() => setTimeout(() => setAt(null))}>
          {children(() => setAt(null))}
        </Popover>
      )}
    </>
  )
}

export interface MenuItem {
  label?: string
  hint?: string
  on?: boolean
  bad?: boolean
  disabled?: boolean
  run?: () => void
  /** a line between groups */
  sep?: boolean
}

export function MenuList({ items, close }: { items: MenuItem[]; close: () => void }) {
  return (
    <div className="cw-menu" role="menu">
      {items.map((it, i) =>
        it.sep ? (
          <div key={i} className="cw-menu-sep" />
        ) : (
          <button
            key={i} type="button" role="menuitem" disabled={it.disabled}
            className={`cw-menu-item${it.bad ? ' bad' : ''}`}
            onClick={() => {
              close()
              it.run?.()
            }}
          >
            <span className="cw-menu-check">{it.on ? '✓' : ''}</span>
            <span className="cw-menu-label">{it.label}</span>
            {it.hint && <span className="cw-menu-hint">{it.hint}</span>}
          </button>
        ),
      )}
    </div>
  )
}

const PALETTE = [
  '#ffffff', '#c3c2b7', '#787b86', '#2c2c2a', '#e66767', '#f23645', '#ff9800', '#fab219',
  '#0ca30c', '#26a69a', '#00bcd4', '#3987e5', '#2962ff', '#7e57c2', '#a06be0', '#e040fb',
]

const parts = (c: string): { hex: string; a: number } => {
  if (c.startsWith('#')) {
    const h = c.length === 4 ? `#${[...c.slice(1)].map((x) => x + x).join('')}` : c
    return { hex: h.slice(0, 7), a: h.length === 9 ? parseInt(h.slice(7), 16) / 255 : 1 }
  }
  const m = /rgba?\(([^)]+)\)/.exec(c)
  if (!m) return { hex: '#3987e5', a: 1 }
  const n = m[1].split(/[ ,/]+/).map(Number)
  return { hex: `#${n.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`, a: n[3] ?? 1 }
}
const joined = (hex: string, a: number) => {
  if (a >= 1) return hex
  const n = parseInt(hex.slice(1), 16)
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${Math.round(a * 100) / 100})`
}

export function ColorField({ value, onChange, label = 'Colour' }: { value: string; onChange: (c: string) => void; label?: string }) {
  const { hex, a } = parts(value)
  return (
    <Drop title={label} className="cw-swatch" label={<span style={{ background: value || 'transparent' }} />}>
      {() => (
        <div className="cw-colors">
          <div className="cw-palette">
            {PALETTE.map((c) => (
              <button
                key={c} type="button" title={c} aria-label={c} className={c === hex ? 'on' : ''}
                style={{ background: c }} onClick={() => onChange(joined(c, a))}
              />
            ))}
          </div>
          <label>
            Custom <input type="color" value={hex} onChange={(e) => onChange(joined(e.target.value, a))} />
          </label>
          <label>
            Opacity
            <input type="range" min={0} max={1} step={0.01} value={a} onChange={(e) => onChange(joined(hex, Number(e.target.value)))} />
            <span className="num">{Math.round(a * 100)}%</span>
          </label>
        </div>
      )}
    </Drop>
  )
}

/** A number box that lets a half-typed number be, and gives back what is
 *  good. */
export function NumField({ value, onChange, min, max, step, width }: {
  value: number; onChange: (v: number) => void; min?: number; max?: number; step?: number; width?: number
}) {
  const [text, setText] = useState(String(value))
  const typing = useRef(false)
  useEffect(() => {
    if (!typing.current) setText(String(value))
  }, [value])
  const take = (s: string) => {
    const v = Number(s)
    if (s.trim() === '' || !Number.isFinite(v)) return
    if ((min !== undefined && v < min) || (max !== undefined && v > max)) return
    onChange(v)
  }
  return (
    <input
      className="trade-input cw-num" type="number" min={min} max={max} step={step ?? 'any'} value={text}
      style={width ? { width } : undefined}
      onFocus={() => (typing.current = true)}
      onBlur={() => {
        typing.current = false
        setText(String(value))
      }}
      onChange={(e) => {
        setText(e.target.value)
        take(e.target.value)
      }}
    />
  )
}

export const pctClass = (v: number | null | undefined) => (v == null || v === 0 ? 'delta-flat' : v > 0 ? 'delta-up' : 'delta-down')

export const errText = (e: unknown) => (e instanceof Error ? e.message : String(e))
