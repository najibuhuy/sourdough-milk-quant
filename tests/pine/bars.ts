import type { Bar } from '../../src/pine/types'

/** Synthetic bars, made the same way by the generator of the golden files,
 *  from whole numbers so that both come to the same prices. */
export interface Spec {
  seed: number
  n: number
  start: number
  ms: number
  p0: number
  /** no bars on weekends, gaps, some without volume */
  week: boolean
}

export function synthetic(s: Spec): Bar[] {
  let x = s.seed >>> 0
  const rnd = (n: number) => {
    x = (x ^ (x << 13)) >>> 0
    x = (x ^ (x >>> 17)) >>> 0
    x = (x ^ (x << 5)) >>> 0
    return x % n
  }
  const out: Bar[] = []
  let p = s.p0
  let t = s.start
  for (let i = 0; i < s.n; i++) {
    let o = p
    if (s.week && rnd(12) === 0) o += Math.trunc(((rnd(2001) - 1000) * p) / 50_000)
    const dir = Math.floor(i / 90) % 2 === 1 ? -1 : 1
    const c = Math.max(o + Math.trunc(((rnd(2001) - 1000) * p) / 80_000) + Math.trunc((dir * p) / 900), 100)
    const h = Math.max(o, c) + rnd(Math.trunc(p / 200) + 1)
    const l = Math.max(Math.min(o, c) - rnd(Math.trunc(p / 200) + 1), 50)
    let v = 1000 + rnd(5000)
    if (s.week && i % 47 === 0) v = 0
    out.push({ t, o: o / 100, h: h / 100, l: l / 100, c: c / 100, v: v / 10 })
    p = c
    t += s.ms
    while (s.week && [0, 6].includes(new Date(t).getUTCDay())) t += 86_400_000
  }
  return out
}

/** Bars as bars.json keeps them: the time since the one before, then o, h, l,
 *  c and v. */
export function parseBars(s: string): Bar[] {
  let t = 0
  if (s === '') return []
  return s.split(' ').map((row) => {
    const [dt, o, h, l, c, v] = row.split(',').map(Number)
    t += dt
    return { t, o, h, l, c, v }
  })
}
