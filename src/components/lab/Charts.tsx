import { useEffect, useMemo, useRef, useState } from 'react'
import { niceTicks } from '../../chart/engine'
import { isIntraday } from '../../chart/interval'
import { fmtDate, fmtStamp, monthName } from '../../chart/time'
import { clamp } from '../../chart/util'
import type { Num } from '../../lab/api'

export const pct = (v: Num | undefined, d = 1) => (v == null ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(d)}%`)
export const plain = (v: Num | undefined, d = 2) => (v == null ? '—' : v.toFixed(d))
/** The date of a candle, with the time where a day has several. */
export const dated = (iv: string) => (t: number) => (isIntraday(iv) ? fmtStamp(t, 'UTC') : fmtDate(t, 'UTC'))

/** Follows the width a chart has, so that its text is never stretched. */
function useWidth() {
  const box = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(0)
  useEffect(() => {
    if (!box.current) return
    const o = new ResizeObserver(([e]) => setW(Math.floor(e.contentRect.width)))
    o.observe(box.current)
    return () => o.disconnect()
  }, [])
  return [box, w] as const
}

export interface Line {
  name: string
  color: string
  values: Num[]
  thin?: boolean
  /** tells it from another line of the same colour */
  dash?: string
}

const [LEFT, BOTTOM, TOP] = [54, 20, 8]

/** What the points of a chart stand for. */
export interface Along {
  n: number
  /** a point in words, for the caption, and in short for the scale */
  say: (i: number) => string
  short: (i: number) => string
  /** rising numbers to space the points by; evenly without */
  xs?: number[]
  num?: (v: number) => string
}

/** Points that are candles: `first` is the row of the first one, and those
 *  after the last candle are counted from there. */
export function candles(times: number[], iv: string, n = times.length, first = 0): Along {
  const day = dated(iv)
  const past = (i: number) => `+${first + i - times.length + 1}`
  return {
    n,
    say: (i) => (first + i < times.length ? day(times[first + i]) : `${past(i)} after the last candle`),
    short: (i) => (first + i < times.length ? fmtDate(times[first + i], 'UTC').slice(4) : past(i)),
  }
}

/** Where things go in a chart of these points between `lo` and `hi`. */
function frame(w: number, h: number, { n, xs }: Along, lo: number, hi: number) {
  const span = hi - lo || 1
  const wide = Math.max(1, w - LEFT - 6)
  const part = (i: number) => (n < 2 ? 0 : xs ? (xs[i] - xs[0]) / (xs[n - 1] - xs[0]) : i / (n - 1))
  return {
    x: (i: number) => LEFT + part(i) * wide,
    y: (v: number) => TOP + (1 - (v - lo) / span) * (h - TOP - BOTTOM),
    at: (px: number) => {
      const p = (px - LEFT) / wide
      if (!xs) return clamp(Math.round(p * (n - 1)), 0, n - 1)
      let best = 0
      for (let i = 1; i < n; i++) if (Math.abs(part(i) - p) < Math.abs(part(best) - p)) best = i
      return best
    },
  }
}

/** Points to name under a chart: evenly apart, with the first and the last. */
export function evenly(n: number, most: number): number[] {
  const step = Math.max(1, Math.ceil((n - 1) / Math.max(1, most - 1)))
  const at = Array.from({ length: Math.floor((n - 1) / step) + 1 }, (_, k) => k * step)
  const left = n - 1 - at[at.length - 1]
  if (left === 0) return at
  // The last one is always named, in place of its neighbour when that is near.
  return [...(left < step * 0.7 && at.length > 1 ? at.slice(0, -1) : at), n - 1]
}

function Axes({ w, h, along, lo, hi, f, fmt, whole }: {
  w: number; h: number; along: Along; lo: number; hi: number; f: ReturnType<typeof frame>; fmt: (v: number) => string; whole?: boolean
}) {
  const each = Math.max(2, Math.floor((w - LEFT) / 110))
  const { n, xs, num, short } = along
  const stops = xs ? [] : evenly(n, each)
  return (
    <>
      {niceTicks(lo, hi, h > 160 ? 5 : 3).filter((v) => !whole || Number.isInteger(v)).map((v) => (
        <g key={v}>
          <line x1={LEFT} x2={w} y1={f.y(v)} y2={f.y(v)} stroke="var(--grid)" />
          <text x={LEFT - 6} y={f.y(v) + 3.5} textAnchor="end">{fmt(v)}</text>
        </g>
      ))}
      {xs && niceTicks(xs[0], xs[n - 1], Math.min(8, each)).map((v) => {
        const x = LEFT + ((v - xs[0]) / (xs[n - 1] - xs[0])) * (w - LEFT - 6)
        return <text key={v} x={x} y={h - 5} textAnchor={x < LEFT + 20 ? 'start' : x > w - 26 ? 'end' : 'middle'}>{(num ?? String)(v)}</text>
      })}
      {stops.map((i, k, all) => (
        <text key={i} x={f.x(i)} y={h - 5} textAnchor={k === 0 ? 'start' : k === all.length - 1 ? 'end' : 'middle'}>{short(i)}</text>
      ))}
    </>
  )
}

/** Lines over time on one scale; the caption reads them out under the
 *  pointer, and at their end otherwise. */
export function LineChart({ title, along, lines, fmt, height = 240, zero, fill, whole }: {
  title: string; along: Along; lines: Line[]; fmt: (v: number) => string; height?: number
  /** the values are whole numbers, and so are the scale's */
  whole?: boolean
  /** a level that is always in sight, such as the money put in */
  zero?: number
  /** shades the first line from `zero` */
  fill?: boolean
}) {
  const [box, w] = useWidth()
  const [at, setAt] = useState<number | null>(null)
  const n = along.n
  const { lo, hi, step } = useMemo(() => {
    const all = lines.flatMap((l) => l.values).filter((v): v is number => v !== null)
    if (zero !== undefined) all.push(zero)
    return { lo: all.reduce((a, b) => Math.min(a, b), Infinity), hi: all.reduce((a, b) => Math.max(a, b), -Infinity), step: Math.max(1, Math.ceil(n / 1600)) }
  }, [lines, zero, n])
  if (n < 2 || !Number.isFinite(lo)) return null
  const f = frame(w, height, along, lo, hi)
  const path = (v: Num[]) => {
    const p: string[] = []
    for (let i = 0; i < n; i += i + step < n || i === n - 1 ? step : n - 1 - i) {
      const x = v[i]
      if (x !== null && x !== undefined) p.push(`${f.x(i).toFixed(1)},${f.y(x).toFixed(1)}`)
    }
    return p.join(' ')
  }
  const i = Math.min(at ?? n - 1, n - 1)
  const base = zero === undefined ? null : f.y(zero)
  return (
    <figure className="lab-fig">
      <figcaption>
        <b>{title}</b>
        {lines.map((l) => (
          <span key={l.name}><i style={{ background: l.dash ? `repeating-linear-gradient(90deg, ${l.color} 0 3px, transparent 3px 5px)` : l.color }} />{l.name} <span className="num">{l.values[i] == null ? '—' : fmt(l.values[i] as number)}</span></span>
        ))}
        <span className="cw-dim">{along.say(i)}</span>
      </figcaption>
      <div
        ref={box} style={{ height }}
        onPointerMove={(e) => setAt(f.at(e.clientX - e.currentTarget.getBoundingClientRect().left))}
        onPointerLeave={() => setAt(null)}
      >
        {w > 0 && (
          <svg width={w} height={height} role="img" aria-label={`${title}, ${along.say(0)} to ${along.say(n - 1)}`}>
            <Axes w={w} h={height} along={along} lo={lo} hi={hi} f={f} fmt={fmt} whole={whole} />
            {base !== null && <line x1={LEFT} x2={w} y1={base} y2={base} stroke="var(--baseline)" />}
            {fill && base !== null && <polygon points={`${f.x(0)},${base} ${path(lines[0].values)} ${f.x(n - 1)},${base}`} fill={lines[0].color} opacity=".16" />}
            {[...lines].reverse().map((l) => <polyline key={l.name} points={path(l.values)} fill="none" stroke={l.color} strokeWidth={l.thin ? 1.5 : 2} strokeDasharray={l.dash} strokeLinejoin="round" />)}
            {at !== null && (
              <>
                <line x1={f.x(at)} x2={f.x(at)} y1={TOP} y2={height - BOTTOM} stroke="var(--text-muted)" strokeDasharray="3 3" />
                {lines.map((l) => l.values[at] != null && <circle key={l.name} cx={f.x(at)} cy={f.y(l.values[at] as number)} r="4" fill={l.color} stroke="var(--surface-1)" strokeWidth="2" />)}
              </>
            )}
          </svg>
        )}
      </div>
    </figure>
  )
}

/** The spread of many simulated paths: the middle, where half of them are, and
 *  where nine in ten are. */
export function Fan({ title, along, paths }: { title: string; along: Along; paths: Num[][] }) {
  const [box, w] = useWidth()
  const [at, setAt] = useState<number | null>(null)
  const n = along.n
  if (n < 2) return null
  const height = 260
  const all = paths.flat().filter((v): v is number => v !== null)
  const [lo, hi] = [Math.min(0, ...all), Math.max(0, ...all)]
  const f = frame(w, height, along, lo, hi)
  const edge = (k: number) => paths.map((p, i) => `${f.x(i).toFixed(1)},${f.y(p[k] ?? 0).toFixed(1)}`)
  const band = (a: number, b: number) => [...edge(a), ...edge(b).reverse()].join(' ')
  const p = paths[at ?? n - 1]
  return (
    <figure className="lab-fig">
      <figcaption>
        <b>{title}</b>
        <span><i style={{ background: 'var(--accent)' }} />Middle <span className="num">{pct(p[2], 0)}</span></span>
        <span><i style={{ background: 'var(--accent)', opacity: 0.45 }} />Half of them <span className="num">{pct(p[1], 0)} to {pct(p[3], 0)}</span></span>
        <span><i style={{ background: 'var(--accent)', opacity: 0.2 }} />Nine in ten <span className="num">{pct(p[0], 0)} to {pct(p[4], 0)}</span></span>
        <span className="cw-dim">{along.say(at ?? n - 1)}</span>
      </figcaption>
      <div
        ref={box} style={{ height }}
        onPointerMove={(e) => setAt(f.at(e.clientX - e.currentTarget.getBoundingClientRect().left))}
        onPointerLeave={() => setAt(null)}
      >
        {w > 0 && (
          <svg width={w} height={height} role="img" aria-label={title}>
            <Axes w={w} h={height} along={along} lo={lo} hi={hi} f={f} fmt={(v) => `${v.toFixed(0)}%`} />
            <polygon points={band(0, 4)} fill="var(--accent)" opacity=".14" />
            <polygon points={band(1, 3)} fill="var(--accent)" opacity=".24" />
            <line x1={LEFT} x2={w} y1={f.y(0)} y2={f.y(0)} stroke="var(--baseline)" />
            <polyline points={edge(2).join(' ')} fill="none" stroke="var(--accent)" strokeWidth="2" strokeLinejoin="round" />
            {at !== null && <line x1={f.x(at)} x2={f.x(at)} y1={TOP} y2={height - BOTTOM} stroke="var(--text-muted)" strokeDasharray="3 3" />}
          </svg>
        )}
      </div>
    </figure>
  )
}

/** A cell's shade: the further from 0, the stronger. */
export const shade = (v: Num, most: number, good = 'var(--accent)', bad = 'var(--down)') =>
  v === null ? undefined : `color-mix(in srgb, ${v >= 0 ? good : bad} ${Math.round(Math.min(1, Math.abs(v) / (most || 1)) * 62)}%, var(--surface-1))`

/** The score of each pair of settings. One bright cell among dark ones is
 *  likelier luck than a bright field is. */
export function ScoreMap({ x, y, xs, ys, scores, best, onPick }: {
  x: string; y: string; xs: number[]; ys: number[]; scores: Num[][]; best: [number, number]; onPick: (x: number, y: number) => void
}) {
  const most = Math.max(...scores.flat().map((v) => Math.abs(v ?? 0)))
  return (
    <div className="lab-scroll">
      <table className="lab-map">
        <thead>
          <tr><th scope="col">{y} ↓ {x} →</th>{xs.map((v) => <th key={v} scope="col" className="num">{v}</th>)}</tr>
        </thead>
        <tbody>
          {ys.map((v, j) => (
            <tr key={v}>
              <th scope="row" className="num">{v}</th>
              {xs.map((u, i) => {
                const s = scores[j][i]
                return (
                  <td key={u} className={u === best[0] && v === best[1] ? 'best' : ''} style={{ background: shade(s, most) }}>
                    {s === null ? '' : <button type="button" title={`Use ${x} ${u}, ${y} ${v}`} onClick={() => onPick(u, v)}>{s.toFixed(2)}</button>}
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** Each month's return, a year a row. */
export function Months({ months, years }: { months: { year: number; month: number; return_pct: Num }[]; years: { year: number; return_pct: Num }[] }) {
  const most = Math.max(1, ...months.map((m) => Math.abs(m.return_pct ?? 0)))
  const of = new Map(months.map((m) => [m.year * 12 + m.month, m.return_pct]))
  return (
    <div className="lab-scroll">
      <table className="lab-map">
        <thead>
          <tr><th scope="col">Year</th>{Array.from({ length: 12 }, (_, m) => <th key={m} scope="col" className="num">{monthName(m)}</th>)}<th scope="col" className="num">All</th></tr>
        </thead>
        <tbody>
          {years.map((y) => (
            <tr key={y.year}>
              <th scope="row">{y.year}</th>
              {Array.from({ length: 12 }, (_, m) => {
                const v = of.get(y.year * 12 + m + 1)
                return <td key={m} style={{ background: v == null ? undefined : shade(v, most, 'var(--up)') }}>{v == null ? '' : v.toFixed(1)}</td>
              })}
              <td><b>{y.return_pct?.toFixed(1) ?? '—'}</b></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
