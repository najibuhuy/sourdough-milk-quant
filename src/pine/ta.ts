// Pine Script engine, a TypeScript port of OpenBar's work/pine.
// MIT License, Copyright (c) 2026 margbug01. See LICENSE-OpenBar.

// The functions of what came before: moving averages, extremes, crosses and
// the other ta.* ones, each keeping its values by bar.

import type { Compiler } from './compile'
import { given, numX, seriesBuffer, tupleX, type Cx, type Machine, type NumFn } from './core'
import { length, nan, round, truth } from './num'
import { builtinFuncs, fn, need, or, type Bfn } from './registry'
import { barX, trueRange } from './source'

/** Keeps v's values by bar in a buffer of its own. */
function record(c: Compiler, v: Cx): { rec: NumFn; b: number } {
  const b = c.slot(seriesBuffer, false)
  const { f } = v
  return { rec: (m) => (m.buf[b][m.i] = f(m)), b }
}

/** The n values of b from lo on, oldest first. */
interface Win {
  b: Float64Array
  lo: number
  n: number
}

/** The last n values of buffer b up to the bar, null while there are fewer. */
function winOf(w: Win, m: Machine, b: number, n: number): Win | null {
  if (n < 1 || m.i < n - 1) return null
  if (n > 32) m.budget.spend(n >> 3)
  w.b = m.buf[b]
  w.lo = m.i - n + 1
  w.n = n
  return w
}

const newWin = (): Win => ({ b: new Float64Array(0), lo: 0, n: 0 })

/** Gives src's last ln values up to the bar, null while there are fewer. */
function windowOf(c: Compiler, src: Cx, ln: Cx): (m: Machine) => Win | null {
  const w = newWin()
  const lf = ln.f
  if (c.local > c.depth && src.hist !== null) {
    // In an if, a switch or a loop, the call may not run on every bar, and a
    // window it kept would have holes: one of high, of a variable, is read
    // from the source's own past instead. (c.depth counts the functions among
    // c.local.)
    if (src.histSlot > 0) c.requireHistory(src.histSlot - 1, ln)
    const { hist } = src
    return (m) => {
      const n = length(lf(m))
      if (n < 1 || m.i < n - 1) return null
      m.budget.spend(n)
      if (w.b.length < n) w.b = new Float64Array(n + 16)
      for (let k = 0; k < n; k++) w.b[n - 1 - k] = hist(m, k)
      w.n = n
      return w
    }
  }
  const { rec, b } = record(c, src)
  return (m) => {
    rec(m)
    return winOf(w, m, b, length(lf(m)))
  }
}

function past(m: Machine, b: number, k: number): number {
  return k < 0 || k > m.i ? nan : m.buf[b][m.i - k]
}

/** A function of a source's last length values. One argument is the length,
 *  the source then def ('high' for ta.highest). */
function rolling(def: string, f: (w: Win) => number): Bfn {
  return {
    params: ['source', 'length'],
    compile(c, a, x) {
      let [src, ln] = a
      if (def !== '' && !given(ln)) {
        ln = src
        src = barX(def)
      }
      const args = [src, ln]
      need(x, args, ['source', 'length'], ['source', 'length'])
      const window = windowOf(c, src, ln)
      return numX((m) => {
        const w = window(m)
        return w === null ? nan : f(w)
      })
    },
  }
}

// A sum with a na in it is na, so that the functions of sums need not look for
// one.

function sum(w: Win): number {
  const { b, lo, n } = w
  let s = 0
  for (let j = lo, end = lo + n; j < end; j++) s += b[j]
  return s
}

const mean = (w: Win) => sum(w) / w.n

function weighted(w: Win): number {
  const { b, lo, n } = w
  let s = 0
  let norm = 0
  for (let j = 0; j < n; j++) {
    s += b[lo + j] * (j + 1)
    norm += j + 1
  }
  return s / norm
}

/** The mean distance from the mean mu. */
function meanDev(w: Win, mu: number): number {
  const { b, lo, n } = w
  let s = 0
  for (let j = lo, end = lo + n; j < end; j++) s += Math.abs(b[j] - mu)
  return s / n
}

/** The values of w that are not na, in order. */
function numbers(w: Win): Float64Array {
  const s = w.b.slice(w.lo, w.lo + w.n)
  let k = 0
  for (const v of s) if (v === v) s[k++] = v
  return s.subarray(0, k).sort()
}

function highest(w: Win): number {
  const { b, lo, n } = w
  let r = nan
  for (let j = lo, end = lo + n; j < end; j++) {
    const v = b[j]
    if (v > r || (r !== r && v === v)) r = v
  }
  return r
}

function lowest(w: Win): number {
  const { b, lo, n } = w
  let r = nan
  for (let j = lo, end = lo + n; j < end; j++) {
    const v = b[j]
    if (v < r || (r !== r && v === v)) r = v
  }
  return r
}

/** How many bars back from the newest the highest (sign 1) or lowest value of
 *  w is, negative: the newest of those alike. */
function extremeAt(w: Win, sign: number): number {
  const { b, lo, n } = w
  let best = nan
  let at = nan
  for (let j = n - 1; j >= 0; j--) {
    const v = b[lo + j]
    if (v === v && (best !== best || (v - best) * sign > 0)) {
      best = v
      at = j - (n - 1)
    }
  }
  return at + 0
}

type Alpha = (n: number) => number
const emaAlpha: Alpha = (n) => 2 / (n + 1)
const rmaAlpha: Alpha = (n) => 1 / n

/** Seeded with the SMA of the first n values, then each value weighed in by
 *  alpha. */
function smooth(c: Compiler, src: Cx, ln: Cx, alpha: Alpha): Cx {
  const { rec, b } = record(c, src)
  const o = c.previousSlot()
  const lf = ln.f
  const w = newWin()
  return numX((m) => {
    const v = rec(m)
    const n = length(lf(m))
    const was = m.i > 0 ? m.history(o, 1) : nan
    let r = nan
    if (was === was && n >= 1) {
      const al = alpha(n)
      r = al * v + (1 - al) * was
    } else if (winOf(w, m, b, n) !== null) {
      r = mean(w)
    }
    m.regs[o] = r
    return r
  })
}

/** ta.ema (alpha 2/(n+1)) or ta.rma (1/n). */
function smoothing(alpha: Alpha): Bfn {
  const params = ['source', 'length']
  return {
    params,
    compile(c, a, x) {
      need(x, a, params, params)
      return smooth(c, a[0], a[1], alpha)
    },
  }
}

/** f of src's last ln values, its window kept on every bar the call runs. */
function kept(c: Compiler, src: Cx, ln: Cx, f: (w: Win) => number): Cx {
  const { rec, b } = record(c, src)
  const lf = ln.f
  const w = newWin()
  return numX((m) => {
    rec(m)
    return winOf(w, m, b, length(lf(m))) === null ? nan : f(w)
  })
}

const sl = ['source', 'length']

Object.assign(builtinFuncs, {
  'math.sum': rolling('', sum),
  'ta.sma': rolling('', mean),
  'ta.ema': smoothing(emaAlpha),
  'ta.rma': smoothing(rmaAlpha),
  'ta.wma': rolling('', weighted),
  'ta.dev': rolling('', (w) => meanDev(w, mean(w))),
  'ta.median': rolling('', (w) => {
    const s = numbers(w)
    const n = s.length
    if (n === 0) return nan
    return n % 2 === 1 ? s[n >> 1] : (s[n / 2 - 1] + s[n / 2]) / 2
  }),
  'ta.highest': rolling('high', highest),
  'ta.lowest': rolling('low', lowest),
  'ta.highestbars': rolling('high', (w) => extremeAt(w, 1)),
  'ta.lowestbars': rolling('low', (w) => extremeAt(w, -1)),
  'ta.range': rolling('', (w) => highest(w) - lowest(w)),
  'ta.percentrank': rolling('', (w) => {
    const { b, lo, n } = w
    const cur = b[lo + n - 1]
    if (cur !== cur) return nan
    let k = 0
    for (let j = lo; j < lo + n - 1; j++) if (b[j] <= cur) k++
    return (100 * k) / (n - 1)
  }),
  'ta.stdev': fn([...sl, 'biased'], sl, (c, a) => deviation(c, a, true)),
  'ta.variance': fn([...sl, 'biased'], sl, (c, a) => deviation(c, a, false)),
  'ta.percentile_nearest_rank': fn([...sl, 'percentage'], [...sl, 'percentage'], (c, a) => {
    const window = windowOf(c, a[0], a[1])
    const pf = a[2].f
    return numX((m) => {
      const w = window(m)
      const p = pf(m)
      if (w === null || !(p >= 0 && p <= 100)) return nan
      const s = numbers(w)
      if (s.length === 0) return nan
      return s[Math.max(1, Math.ceil((p * s.length) / 100)) - 1]
    })
  }),
  'ta.vwma': fn(sl, sl, (c, a) => {
    const src = a[0].f
    const pv = kept(c, numX((m) => src(m) * m.V[m.i]), a[1], mean).f
    const v = kept(c, numX((m) => m.V[m.i]), a[1], mean).f
    return numX((m) => {
      const p = pv(m)
      const q = v(m)
      return q === 0 ? nan : p / q
    })
  }),
  'ta.hma': fn(sl, sl, (c, a) => {
    const { rec, b } = record(c, a[0])
    const ln = a[1].f
    const diff = c.slot(seriesBuffer, false)
    const w = newWin()
    const wma = (m: Machine, of: number, n: number) => (winOf(w, m, of, n) === null ? nan : weighted(w))
    return numX((m) => {
      rec(m)
      const n = ln(m)
      m.buf[diff][m.i] = 2 * wma(m, b, length(Math.floor(n / 2))) - wma(m, b, length(n))
      return wma(m, diff, length(round(Math.sqrt(n))))
    })
  }),
  'ta.alma': fn(['series', 'length', 'offset', 'sigma', 'floor'], ['series', 'length', 'offset', 'sigma'], (c, a) => {
    const { rec, b } = record(c, a[0])
    const [, lf, of, sf] = a.map((v) => v.f)
    const fl = or(a[4], 0).f
    const w = newWin()
    return numX((m) => {
      rec(m)
      const n = length(lf(m))
      if (winOf(w, m, b, n) === null) return nan
      let mid = of(m) * (n - 1)
      const sigma = sf(m)
      if (truth(fl(m))) mid = Math.floor(mid)
      const s = n / sigma
      let norm = 0
      let total = 0
      for (let i = 0; i < n; i++) {
        const wt = Math.exp(-((i - mid) * (i - mid)) / (2 * s * s))
        norm += wt
        total += w.b[w.lo + i] * wt
      }
      return total / norm
    })
  }),
  'ta.swma': fn(['source'], ['source'], (c, a) => {
    const { rec, b } = record(c, a[0])
    const w = newWin()
    return numX((m) => {
      rec(m)
      if (winOf(w, m, b, 4) === null) return nan
      const v = w.b
      const j = w.lo
      return v[j] / 6 + (v[j + 1] * 2) / 6 + (v[j + 2] * 2) / 6 + v[j + 3] / 6
    })
  }),
  'ta.linreg': fn([...sl, 'offset'], sl, (c, a) => {
    const { rec, b } = record(c, a[0])
    const lf = a[1].f
    const off = or(a[2], 0).f
    const w = newWin()
    return numX((m) => {
      rec(m)
      const n = length(lf(m))
      if (winOf(w, m, b, n) === null) return nan
      let sx = 0
      let sy = 0
      let sxx = 0
      let sxy = 0
      for (let j = 0; j < n; j++) {
        const v = w.b[w.lo + j]
        sx += j
        sy += v
        sxx += j * j
        sxy += j * v
      }
      const d = n * sxx - sx * sx
      const slope = d !== 0 ? (n * sxy - sx * sy) / d : 0
      const intercept = (sy - slope * sx) / n
      return intercept + slope * (n - 1 - off(m))
    })
  }),
  'ta.correlation': fn(['source1', 'source2', 'length'], ['source1', 'source2', 'length'], (c, a) => {
    const p = record(c, a[0])
    const q = record(c, a[1])
    const lf = a[2].f
    const wp = newWin()
    const wq = newWin()
    return numX((m) => {
      p.rec(m)
      q.rec(m)
      const n = length(lf(m))
      if (winOf(wp, m, p.b, n) === null) return nan
      winOf(wq, m, q.b, n)
      const mp = mean(wp)
      const mq = mean(wq)
      if (mp !== mp || mq !== mq) return nan
      let pq = 0
      let pp = 0
      let qq = 0
      for (let j = 0; j < n; j++) {
        const dp = wp.b[wp.lo + j] - mp
        const dq = wq.b[wq.lo + j] - mq
        pq += dp * dq
        pp += dp * dp
        qq += dq * dq
      }
      return pp === 0 || qq === 0 ? nan : pq / Math.sqrt(pp * qq)
    })
  }),
  'ta.change': fn(sl, ['source'], (c, a) => change(c, a, (v, old) => v - old)),
  'ta.mom': fn(sl, sl, (c, a) => change(c, a, (v, old) => v - old)),
  'ta.roc': fn(sl, sl, (c, a) => change(c, a, (v, old) => (old === 0 ? nan : (100 * (v - old)) / old))),
  'ta.rsi': fn(sl, sl, (c, a) => {
    const { rec, b } = record(c, a[0])
    // Math.max and Math.min of na are na, as wanted.
    const up = smooth(c, numX((m) => Math.max(rec(m) - past(m, b, 1), 0)), a[1], rmaAlpha).f
    const down = smooth(c, numX((m) => -Math.min(m.buf[b][m.i] - past(m, b, 1), 0)), a[1], rmaAlpha).f
    return numX((m) => {
      const u = up(m)
      const d = down(m)
      if (u !== u || d !== d) return nan
      if (d === 0) return 100
      if (u === 0) return 0
      return 100 - 100 / (1 + u / d)
    })
  }),
  'ta.tr': fn(['handle_na'], [], (_, a) => {
    const h = or(a[0], 0).f
    return numX((m) => trueRange(m, truth(h(m))))
  }),
  'ta.atr': fn(['length'], ['length'], (c, a) => smooth(c, numX((m) => trueRange(m, true)), a[0], rmaAlpha)),
  'ta.cum': fn(['source'], ['source'], (c, a) => cumOf(c, a[0].f)),
  'ta.max': fn(['source'], ['source'], (c, a) => allTime(c, a[0].f, Math.max)),
  'ta.min': fn(['source'], ['source'], (c, a) => allTime(c, a[0].f, Math.min)),
  'ta.cross': cross((p, q) => (p > 0 && q <= 0) || (p < 0 && q >= 0)),
  'ta.crossover': cross((p, q) => p > 0 && q <= 0),
  'ta.crossunder': cross((p, q) => p < 0 && q >= 0),
  'ta.rising': trend(1),
  'ta.falling': trend(-1),
  'ta.barssince': fn(['condition'], ['condition'], (c, a) => {
    const last = c.previousSlot()
    const cond = a[0].f
    return numX((m) => {
      let at = m.i > 0 ? m.history(last, 1) : nan
      if (truth(cond(m))) at = m.i
      m.regs[last] = at
      return m.i - at
    })
  }),
  'ta.valuewhen': fn(['condition', 'source', 'occurrence'], ['condition', 'source'], (c, a) => {
    const cond = record(c, a[0])
    const src = record(c, a[1])
    const occ = or(a[2], 0).f
    return numX((m) => {
      cond.rec(m)
      src.rec(m)
      let k = length(occ(m))
      if (k < 0) return nan
      const held = m.buf[cond.b]
      let j = m.i
      for (; j >= 0; j--) if (truth(held[j]) && k-- === 0) break
      m.budget.spend((m.i - j) >> 3)
      return j < 0 ? nan : m.buf[src.b][j]
    })
  }),
  'ta.pivothigh': pivot('high', 1),
  'ta.pivotlow': pivot('low', -1),
  'ta.macd': fn(['source', 'fastlen', 'slowlen', 'siglen'], ['source', 'fastlen', 'slowlen', 'siglen'], (c, a) => {
    const at = c.newLocal(false)
    const src = numX((m) => m.regs[at])
    const fast = smooth(c, src, a[1], emaAlpha).f
    const slow = smooth(c, src, a[2], emaAlpha).f
    const dif = c.newLocal(false)
    const signal = smooth(c, numX((m) => m.regs[dif]), a[3], emaAlpha).f
    const { f } = a[0]
    return tupleX(3, (m) => {
      m.regs[at] = f(m)
      const d = fast(m) - slow(m)
      m.regs[dif] = d
      const s = signal(m)
      return [d, s, d - s]
    })
  }),
  'ta.stoch': fn(['source', 'high', 'low', 'length'], ['source', 'high', 'low', 'length'], (c, a) => {
    const h = record(c, a[1])
    const l = record(c, a[2])
    const src = a[0].f
    const lf = a[3].f
    const w = newWin()
    return numX((m) => {
      h.rec(m)
      l.rec(m)
      const v = src(m)
      const n = length(lf(m))
      if (winOf(w, m, h.b, n) === null) return nan
      const hi = highest(w)
      winOf(w, m, l.b, n)
      const lo = lowest(w)
      return hi === lo ? nan : (100 * (v - lo)) / (hi - lo)
    })
  }),
  'ta.cci': fn(sl, sl, (c, a) => {
    const { rec, b } = record(c, a[0])
    const lf = a[1].f
    const w = newWin()
    return numX((m) => {
      const v = rec(m)
      if (winOf(w, m, b, length(lf(m))) === null) return nan
      const mu = mean(w)
      const dev = meanDev(w, mu)
      return dev === 0 ? 0 : (v - mu) / (0.015 * dev)
    })
  }),
  'ta.vwap': fn(['source', 'anchor', 'stdev_mult'], ['source'], (c, a) => vwapOf(c, a[0], a[1], a[2])),
} satisfies Record<string, Bfn>)

function deviation(c: Compiler, a: Cx[], root: boolean): Cx {
  const { rec, b } = record(c, a[0])
  const lf = a[1].f
  const biased = or(a[2], 1).f
  const w = newWin()
  return numX((m) => {
    rec(m)
    if (winOf(w, m, b, length(lf(m))) === null) return nan
    const mu = mean(w)
    let s = 0
    for (let j = w.lo, end = w.lo + w.n; j < end; j++) {
      const d = w.b[j] - mu
      s += d * d
    }
    const v = s / (truth(biased(m)) ? w.n : w.n - 1)
    return root ? Math.sqrt(v) : v
  })
}

function change(c: Compiler, a: Cx[], f: (v: number, old: number) => number): Cx {
  const { rec, b } = record(c, a[0])
  const ln = or(a[1], 1).f
  return numX((m) => {
    const v = rec(m)
    return f(v, past(m, b, length(ln(m))))
  })
}

/** What src adds up to from the first bar on. */
export function cumOf(c: Compiler, src: NumFn): Cx {
  const o = c.previousSlot()
  return numX((m) => {
    const v = src(m)
    let sum = m.i > 0 ? m.history(o, 1) : 0
    if (sum !== sum) sum = 0
    if (v === v) sum += v
    m.regs[o] = sum
    return sum
  })
}

function allTime(c: Compiler, src: NumFn, f: (a: number, b: number) => number): Cx {
  const o = c.previousSlot()
  return numX((m) => {
    let v = src(m)
    const was = m.i > 0 ? m.history(o, 1) : nan
    if (was === was) v = v !== v ? was : f(v, was)
    m.regs[o] = v
    return v
  })
}

/** test takes how far source1 is above source2 now, and on the bar before. */
function cross(test: (now: number, before: number) => boolean): Bfn {
  const params = ['source1', 'source2']
  return fn(params, params, (c, a) => {
    const p = record(c, a[0])
    const q = record(c, a[1])
    return numX((m) => {
      const now = p.rec(m) - q.rec(m)
      const before = past(m, p.b, 1) - past(m, q.b, 1)
      return test(now, before) ? 1 : 0
    })
  })
}

function trend(sign: number): Bfn {
  return fn(sl, sl, (c, a) => {
    const { rec, b } = record(c, a[0])
    const lf = a[1].f
    return numX((m) => {
      const v = rec(m)
      const n = length(lf(m))
      if (m.i < n || v !== v) return 0
      if (n > 32) m.budget.spend(n >> 3)
      for (let k = 1; k <= n; k++) if ((v - past(m, b, k)) * sign <= 0) return 0
      return 1
    })
  })
}

/** The value of the bar rightbars back when it is above (sign 1) or below all
 *  leftbars bars before it and rightbars after it, else na. */
function pivot(def: string, sign: number): Bfn {
  const params = ['source', 'leftbars', 'rightbars']
  return {
    params,
    compile(c, a, x) {
      if (!given(a[2])) a = [barX(def), a[0], a[1]]
      need(x, a, params, params)
      const { rec, b } = record(c, a[0])
      const [, left, right] = a.map((v) => v.f)
      const w = newWin()
      return numX((m) => {
        rec(m)
        const l = length(left(m))
        const r = length(right(m))
        if (l < 0 || r < 0) m.fail(`${x.fn}'s leftbars and rightbars cannot be negative`)
        if (winOf(w, m, b, l + r + 1) === null) return nan
        const at = w.lo + l
        const p = w.b[at]
        if (p !== p) return nan
        // As TradingView: a value equal to one on its left is still a pivot,
        // one equal to a value on its right is not, so of equal highs (or
        // lows) the newest is the pivot.
        for (let j = w.lo; j < at; j++) if (!((p - w.b[j]) * sign >= 0)) return nan
        for (let j = at + 1; j <= at + r; j++) if (!((p - w.b[j]) * sign > 0)) return nan
        return p
      })
    },
  }
}

/** The volume weighted average of src from the start of each trading day, or
 *  the bars anchor holds on, on; with a multiplier, that and the bands that
 *  many standard deviations above and below it. */
export function vwapOf(c: Compiler, src: Cx, anchor: Cx, mult: Cx): Cx {
  const pv = c.previousSlot()
  const vv = c.previousSlot()
  const p2 = c.previousSlot()
  const { f } = src
  const starts: NumFn | null = given(anchor) ? anchor.f : null
  // Gives the average, and leaves the standard deviation in sd.
  let sd = nan
  const calc = (m: Machine): number => {
    const { i } = m
    const p = f(m)
    const v = m.V[i]
    let start = i === 0
    if (starts !== null) start = start || truth(starts(m))
    else if (!start) start = m.dayOf(m.T[i]) !== m.dayOf(m.T[i - 1])
    let a = p * v
    let b = v
    let s = p * p * v
    if (!start) {
      a += m.history(pv, 1)
      b += m.history(vv, 1)
      s += m.history(p2, 1)
    }
    m.regs[pv] = a
    m.regs[vv] = b
    m.regs[p2] = s
    if (b === 0) {
      sd = nan
      return nan
    }
    const w = a / b
    sd = Math.sqrt(Math.max(s / b - w * w, 0))
    return w
  }
  if (!given(mult)) return numX(calc)
  const k = mult.f
  return tupleX(3, (m) => {
    const w = calc(m)
    const d = sd * k(m)
    return [w, w + d, w - d]
  })
}
