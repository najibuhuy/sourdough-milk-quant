import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useInfo } from '../../chart/bench'
import { niceTicks } from '../../chart/engine'
import { seriesOf } from '../../chart/feed'
import { dayBars, MOST_DAYS, placeDays, type DayBars } from '../../chart/intraday'
import { lookOf } from '../../chart/look'
import { hline, seg, setLine, text } from '../../chart/paint'
import { closedBy } from '../../chart/replay'
import { fmtClock, fmtDate } from '../../chart/time'
import { barIndex } from '../../chart/transforms'
import { alpha, clamp, fmtDec, fmtShort } from '../../chart/util'
import { displayZone, session, workspace } from '../../chart/workspace'
import { useStore } from '../../lib/tinyStore'
import { errText, IconBtn, Modal, pctClass } from './ui'

const close = () => session.set({ dialog: null })
const LEFT = 58
const TOP = 12
const BOTTOM = 22

/** A day of a daily chart minute by minute: price, average, the close before
 *  and the volume, of one day or of up to ten. */
export function IntradayDialog({ market, t }: { market: string; t: number }) {
  const info = useInfo(market)
  const settings = useStore(workspace, (s) => s.settings)
  const [days] = useState(() => {
    const { bars } = seriesOf(market, '1d')
    const r = session.get().replay
    return r?.id === market ? bars.slice(0, closedBy(bars, r.clock, '1d')) : bars.slice()
  })
  const [last, setLast] = useState(() => clamp(Math.round(barIndex(days, t, 86_400_000)), 0, days.length - 1))
  const [span, setSpan] = useState(1)
  const [got, setGot] = useState<Record<number, DayBars>>({})
  const [err, setErr] = useState<string | null>(null)
  const [hover, setHover] = useState<number | null>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const canvas = useRef<HTMLCanvasElement>(null)
  const asked = useRef(new Set<number>())

  const first = Math.max(0, last - span + 1)
  const shown = useMemo(() => days.slice(first, last + 1), [days, first, last])

  const load = useCallback((i: number) => {
    const day = days[i]
    asked.current.add(day.t)
    dayBars(market, day.t, days[i + 1]?.t ?? null)
      .then((b) => {
        setGot((g) => ({ ...g, [day.t]: b }))
        setErr(null)
      })
      .catch((e) => {
        asked.current.delete(day.t)
        setErr(errText(e))
      })
  }, [days, market])

  useEffect(() => {
    for (let i = first; i <= last; i++) if (!asked.current.has(days[i].t)) load(i)
  }, [first, last, days, load])

  // the day still trading goes on
  const newest = last === days.length - 1 && session.get().replay?.id !== market
  useEffect(() => {
    if (!newest) return
    const timer = setInterval(() => load(days.length - 1), 15_000)
    return () => clearInterval(timer)
  }, [newest, days, load])

  const move = useCallback((by: number) => {
    setHover(null)
    setLast((l) => clamp(l + by, 0, days.length - 1))
  }, [days])
  const widen = useCallback((by: number) => {
    setHover(null)
    setSpan((n) => clamp(n + by, 1, MOST_DAYS))
  }, [])

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const by = { PageUp: -1, ArrowLeft: -1, PageDown: 1, ArrowRight: 1 }[e.key]
      if (by) move(by)
      else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') widen(e.key === 'ArrowUp' ? 1 : -1)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [move, widen])

  // React's own wheel listener is passive and could not keep the page still
  useEffect(() => {
    const el = canvas.current
    if (!el) return
    let sum = 0
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      sum += e.deltaY
      if (Math.abs(sum) < 60) return
      widen(sum > 0 ? 1 : -1)
      sum = 0
    }
    el.addEventListener('wheel', wheel, { passive: false })
    const seen = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }))
    seen.observe(el)
    return () => {
      el.removeEventListener('wheel', wheel)
      seen.disconnect()
    }
  }, [widen])

  const points = useMemo(
    () => placeDays(shown.map((d) => ({ t: d.t, got: got[d.t] })), info.session),
    [shown, got, info.session],
  )
  const prev = first > 0 ? days[first - 1].c : null
  const tz = displayZone(settings.tz, info.timezone)
  const look = lookOf(settings)
  const at = hover === null ? points[points.length - 1] : points[hover]
  const right = Math.max(64, info.decimals * 7 + 44)

  useEffect(() => {
    const el = canvas.current
    const c = el?.getContext('2d')
    if (!el || !c || size.w === 0) return
    const dpr = window.devicePixelRatio || 1
    el.width = size.w * dpr
    el.height = size.h * dpr
    c.setTransform(dpr, 0, 0, dpr, 0, 0)
    if (points.length === 0) return
    const w = size.w - LEFT - right
    const h = size.h - TOP - BOTTOM
    const volH = h * 0.2
    const priceH = h - volH - 10
    const seen = points.flatMap((p) => [p.bar.h, p.bar.l]).concat(prev ?? [])
    let [lo, hi] = [Infinity, -Infinity]
    for (const v of seen) [lo, hi] = [Math.min(lo, v), Math.max(hi, v)]
    const pad = (hi - lo) * 0.06 || hi * 0.001 || 1
    lo -= pad
    hi += pad
    const x = (v: number) => LEFT + v * w
    const y = (v: number) => TOP + ((hi - v) / (hi - lo)) * priceH

    for (const v of niceTicks(lo, hi, 6)) {
      hline(c, y(v), LEFT, LEFT + w, look.grid)
      text(c, fmtDec(v, info.decimals), LEFT + w + 8, y(v), look.muted)
      if (prev) text(c, `${((v / prev - 1) * 100).toFixed(2)}%`, LEFT - 8, y(v), look.muted, 11, 'right')
    }
    const n = shown.length
    shown.forEach((d, i) => {
      if (i > 0) {
        setLine(c, look.border, 1)
        seg(c, Math.round(x(i / n)) + 0.5, TOP, Math.round(x(i / n)) + 0.5, TOP + h)
      }
      const own = points.filter((p) => p.day === i)
      if (n > 1 || own.length === 0) {
        text(c, fmtDate(d.t, info.timezone).slice(4, 10), x((i + 0.5) / n), size.h - 8, look.muted, 11, 'center')
        return
      }
      // one day: a clock about every hundred pixels
      let next = -Infinity
      for (const p of own) {
        const px = x(p.x)
        if (px < next || new Date(p.bar.t).getUTCMinutes() % 30 !== 0 || px > LEFT + w - 20) continue
        text(c, fmtClock(p.bar.t, tz), px, size.h - 8, look.muted, 11, 'center')
        next = px + 100
      }
    })
    if (prev !== null) hline(c, y(prev), LEFT, LEFT + w, look.muted, 1, 'dashed')

    const most = points.reduce((m, p) => Math.max(m, p.bar.v), 0) || 1
    const barW = Math.max(1, (w / points.length) * 0.7)
    points.forEach((p, i) => {
      const before = i > 0 && points[i - 1].day === p.day ? points[i - 1].bar.c : p.bar.o
      c.fillStyle = alpha(p.bar.c >= before ? look.up : look.down, 0.55)
      const vh = (p.bar.v / most) * volH
      c.fillRect(x(p.x) - barW, TOP + h - vh, barW, vh)
    })
    const path = (value: (p: (typeof points)[number]) => number, color: string, width: number) => {
      setLine(c, color, width)
      c.lineJoin = 'round'
      c.beginPath()
      let day = -1
      for (const p of points) {
        const v = value(p)
        if (!Number.isFinite(v)) continue
        if (p.day === day) c.lineTo(x(p.x), y(v))
        else c.moveTo(x(p.x), y(v))
        day = p.day
      }
      c.stroke()
    }
    path((p) => p.avg, look.warn, 1.5)
    path((p) => p.bar.c, look.accent, 2)

    if (hover !== null && points[hover]) {
      const p = points[hover]
      setLine(c, look.muted, 1, 'dotted')
      seg(c, Math.round(x(p.x)) + 0.5, TOP, Math.round(x(p.x)) + 0.5, TOP + h)
      hline(c, y(p.bar.c), LEFT, LEFT + w, look.muted, 1, 'dotted')
      text(c, fmtDec(p.bar.c, info.decimals), LEFT + w + 8, y(p.bar.c), look.tagText, 11, 'left', 'middle', look.tag)
      c.setLineDash([])
      c.beginPath()
      c.arc(x(p.x), y(p.bar.c), 4, 0, 7)
      c.fillStyle = look.accent
      c.fill()
      setLine(c, look.bg, 2)
      c.stroke()
    }
  }, [points, size, hover, look, prev, info, tz, shown, right])

  const waiting = shown.some((d) => !got[d.t])
  const change = at && prev ? (at.bar.c / prev - 1) * 100 : null
  const iv = [...new Set(shown.map((d) => got[d.t]?.interval).filter(Boolean))].join(', ')
  return (
    <Modal
      wide="xl" onClose={close}
      title={`${info.code} · ${fmtDate(shown[0].t, info.timezone)}${span > 1 ? ` – ${fmtDate(days[last].t, info.timezone)}` : ''}`}
      foot={
        <>
          <span className="cw-key"><i style={{ background: look.accent }} />Price</span>
          <span className="cw-key"><i style={{ background: look.warn }} />Average by volume</span>
          <span className="cw-key"><i className="dash" />Close before</span>
          <span className="cw-dim">{iv && `${iv} candles`}</span>
          <span className="cw-grow" />
          <IconBtn icon="prev" label="A day back (Page Up)" disabled={last === 0} onClick={() => move(-1)} />
          <IconBtn icon="next" label="A day on (Page Down)" disabled={last === days.length - 1} onClick={() => move(1)} />
          <IconBtn icon="minus" label="Fewer days (scroll up)" disabled={span === 1} onClick={() => widen(-1)} />
          <span className="num">{span} {span === 1 ? 'day' : 'days'}</span>
          <IconBtn icon="plus" label="More days (scroll down)" disabled={span === MOST_DAYS} onClick={() => widen(1)} />
        </>
      }
    >
      <div className="cw-intra-read num">
        {at ? (
          <>
            <span className="cw-dim">{fmtDate(at.bar.t, tz)} {fmtClock(at.bar.t, tz)}</span>
            <b>{fmtDec(at.bar.c, info.decimals)}</b>
            {change !== null && <span className={pctClass(change)}>{change > 0 ? '+' : ''}{change.toFixed(2)}%</span>}
            {Number.isFinite(at.avg) && <span>avg {fmtDec(at.avg, info.decimals)}</span>}
            <span>vol {fmtShort(at.bar.v)}</span>
          </>
        ) : <span className="cw-dim">{waiting && !err ? 'Loading minutes…' : err ?? 'The source no longer has the minutes of this day'}</span>}
      </div>
      <canvas
        ref={canvas} className="cw-intra" role="img" aria-label={`Minutes of ${market}`}
        onPointerMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect()
          const v = (e.clientX - box.left - LEFT) / (box.width - LEFT - right)
          if (v < 0 || v > 1 || points.length === 0) return setHover(null)
          let k = 0
          points.forEach((p, i) => { if (Math.abs(p.x - v) < Math.abs(points[k].x - v)) k = i })
          setHover(k)
        }}
        onPointerLeave={() => setHover(null)}
      />
    </Modal>
  )
}
