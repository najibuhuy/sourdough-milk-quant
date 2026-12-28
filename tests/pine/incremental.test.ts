import { describe, expect, test } from 'bun:test'
import { BUILTIN_SCRIPTS, compile, createRunner } from '../../src/pine/index'
import type { Bar, RunEnv, RunResult, Script } from '../../src/pine/types'
import { synthetic } from './bars'
import { load } from './golden'

// Tick by tick, a runner must give what a run over the same bars from the
// start gives.

const H = 3_600_000
const hourly = synthetic({ seed: 71, n: 300, start: Math.floor(1.7e12 / H) * H, ms: H, p0: 10_000, week: false })
const daily = synthetic({ seed: 72, n: 300, start: 1_672_617_600_000, ms: 24 * H, p0: 250_000, week: true })

const envs: Record<'hourly' | 'daily', RunEnv> = {
  hourly: { symbol: 'BINANCE:BTCUSDT', interval: '1h', mintick: 0.01, timezone: 'UTC', type: 'crypto', currency: 'USDT' },
  daily: { symbol: 'IDX:BBCA', interval: '1d', mintick: 0.25, timezone: 'UTC', type: 'stock', currency: 'IDR' },
}

const script = (source: string): Script => {
  const r = compile(source)
  if (!r.ok) throw new Error(JSON.stringify(r.errors))
  return r.script
}

const fresh = (s: Script, bars: Bar[], env: RunEnv): RunResult => createRunner(s).update(bars, env)

/** Bars fed as the chart does: the array changed in place, its last item
 *  replaced or a new one pushed. each sees every state of it. */
function live(all: Bar[], from: number, to: number, each: (bars: Bar[], closed: boolean, step: number) => void) {
  const bars = all.slice(0, from)
  let step = 0
  each(bars, true, step++)
  for (let i = from; i < to; i++) {
    const { t, o, h, l, c, v } = all[i]
    bars.push({ t, o, h: o, l: o, c: o, v: v * 0.1 })
    each(bars, false, step++)
    bars[i] = { t, o, h, l: Math.min(o, c), c: h, v: v * 0.4 }
    each(bars, false, step++)
    bars[i] = { t, o, h, l, c: l, v: v * 0.7 }
    each(bars, false, step++)
    bars[i] = { t, o, h, l, c, v }
    // now and then the next bar opens without word that this one closed
    if (i % 3 !== 0) each(bars, true, step++)
  }
}

const snippets = load('extra.jsonl').map((c) => ({ key: c.n, source: c.src! }))
const more = [
  {
    key: 'confirmed',
    source: `//@version=6
indicator("x")
var closed = 0
var ticks = 0
if barstate.isconfirmed
    closed += 1
ticks += 1
plot(closed)
plot(ticks)
plot(barstate.islast ? 1 : 0)
plot(barstate.islastconfirmedhistory ? 1 : 0)
plot(last_bar_index - bar_index)
if barstate.isconfirmed and close > open
    label.new(bar_index, high, str.tostring(closed))
if close > open
    alert("up " + str.tostring(close), alert.freq_once_per_bar_close)
if close < open
    log.info("down " + str.tostring(close))`,
  },
  {
    key: 'containers',
    source: `//@version=6
indicator("x", max_lines_count = 5)
type Node
    float v
    array<float> xs
var nodes = array.new<Node>()
var m = map.new<int, float>()
var x = matrix.new<float>(1, 2, 0)
n = Node.new(close, array.from(open, close))
nodes.push(n)
if nodes.size() > 7
    nodes.shift()
oldest = nodes.first()
oldest.v += 1
oldest.xs.push(high)
m.put(bar_index % 4, m.get(bar_index % 4) + close)
x.add_row(x.rows(), array.from(open, close))
var line l = line.new(na, na, na, na)
if close > open
    l := line.new(bar_index - 1, low, bar_index, high)
l.set_y2(close)
s = 0.0
for q in nodes
    s += q.v + q.xs.sum()
plot(s)
plot(m.get(1))
plot(x.rows() + x.get(x.rows() - 1, 1))`,
  },
  {
    key: 'security',
    source: `//@version=6
indicator("x")
plot(request.security(syminfo.tickerid, "240", close))
plot(request.security(syminfo.tickerid, "240", close[1], lookahead = barmerge.lookahead_on))
plot(request.security(syminfo.tickerid, "D", ta.ema(close, 3)))
plot(request.security(syminfo.tickerid, "D", high, gaps = barmerge.gaps_on))
plot(request.security("OTHER", "D", close))
plot(request.security_lower_tf(syminfo.tickerid, "15", close).size())`,
  },
]

const quarters = hourly.flatMap((b) => [0, 1, 2, 3].map((k) => ({ ...b, t: b.t + (k * H) / 4, c: (b.o * (3 - k) + b.c * (k + 1)) / 4 })))
const security: RunEnv['security'] = (need) => (need.symbol === 'OTHER' ? daily : quarters)

function compare(source: string, kind: 'hourly' | 'daily') {
  const s = script(source)
  const runner = createRunner(s)
  const all = kind === 'hourly' ? hourly : daily
  live(all, 262, 284, (bars, closed, step) => {
    const env: RunEnv = { ...envs[kind], lastClosed: closed, security }
    const got = runner.update(bars, env)
    if (step % 4 !== 0 && step % 7 !== 0) return
    const want = fresh(s, bars, env)
    expect(want.error).toBeNull()
    if (Bun.deepEquals(got, want)) return
    expect({ step, ...got }).toEqual({ step, ...want })
  })
}

describe('tick by tick is the same as from the start', () => {
  for (const { key, source } of BUILTIN_SCRIPTS) {
    test(key, () => {
      compare(source, 'hourly')
      compare(source, 'daily')
    })
  }
  for (const { key, source } of [...snippets, ...more]) test(key, () => compare(source, key.endsWith('_d') ? 'daily' : 'hourly'))
})

describe('the bars a runner is given', () => {
  const s = script('//@version=6\nindicator("x")\nplot(ta.ema(close, 9))\nplot(ta.cum(volume))\nvar n = 0\nn += 1\nplot(n)')

  test('two runners share one array, each changed by the other chart', () => {
    const bars = hourly.slice(0, 200)
    const a = createRunner(s)
    const b = createRunner(s)
    a.update(bars, envs.hourly)
    b.update(bars, envs.hourly)
    for (let i = 200; i < 210; i++) {
      bars.push({ ...hourly[i], c: hourly[i].o })
      a.update(bars, envs.hourly)
      bars[i] = hourly[i]
      a.update(bars, envs.hourly)
      expect(b.update(bars, envs.hourly)).toEqual(fresh(s, bars, envs.hourly))
    }
    expect(a.update(bars, envs.hourly)).toEqual(fresh(s, bars, envs.hourly))
  })

  test('an older page, a gap filled in, fewer bars', () => {
    const r = createRunner(s)
    r.update(hourly.slice(100, 200), envs.hourly)
    const states = [hourly.slice(50, 200), [...hourly.slice(50, 120), ...hourly.slice(130, 220)], hourly.slice(50, 220), hourly.slice(50, 90), [], hourly.slice(0, 1), hourly.slice(0, 300)]
    for (const bars of states) expect(r.update(bars, envs.hourly)).toEqual(fresh(s, bars, envs.hourly))
  })

  test('a bar changed inside the same array', () => {
    const bars = hourly.slice(0, 100)
    const r = createRunner(s)
    r.update(bars, envs.hourly)
    bars[40] = { ...bars[40], c: bars[40].c + 1, h: bars[40].h + 1 }
    bars[99] = { ...bars[99], c: bars[99].l }
    expect(r.update(bars, envs.hourly)).toEqual(fresh(s, bars, envs.hourly))
  })

  test('several bars at once', () => {
    const r = createRunner(s)
    const bars = hourly.slice(0, 100)
    r.update(bars, { ...envs.hourly, lastClosed: false })
    bars.push(...hourly.slice(100, 130))
    expect(r.update(bars, envs.hourly)).toEqual(fresh(s, bars, envs.hourly))
  })

  test('other inputs, another symbol, another interval', () => {
    const src = script('//@version=6\nindicator("x")\nn = input.int(5, "n")\nplot(ta.sma(close, n))\nplot(time("D"))\nplot(syminfo.ticker == "A" ? 1 : 0)')
    const r = createRunner(src)
    const bars = hourly.slice(0, 100)
    for (const env of [envs.hourly, { ...envs.hourly, inputs: { [src.inputs[0].id]: 9 } }, { ...envs.hourly, symbol: 'X:A' }, { ...envs.hourly, timezone: 'Asia/Jakarta' }, envs.hourly]) {
      expect(r.update(bars, env)).toEqual(fresh(src, bars, env))
    }
  })
})

test('varip keeps what ticks did, var does not', () => {
  const s = script(`//@version=6
indicator("x")
varip t = 0
var v = 0
t += 1
v += 1
plot(t)
plot(v)`)
  const r = createRunner(s)
  const bars = hourly.slice(0, 10)
  const env: RunEnv = { ...envs.hourly, lastClosed: false }
  r.update(bars, env)
  for (let k = 0; k < 5; k++) {
    bars[9] = { ...bars[9], c: bars[9].c + 0.01 }
    r.update(bars, env)
  }
  const { plots } = r.update(bars, env)
  expect([plots[0].values[9], plots[1].values[9]]).toEqual([15, 10])
  bars.push(hourly[10])
  // the bar before runs once more, now that it has closed
  const next = r.update(bars, env)
  expect([next.plots[0].values[10], next.plots[1].values[10]]).toEqual([17, 11])
})

test('request.security: bars that come later, and that grow', () => {
  const s = script('//@version=6\nindicator("x")\nplot(request.security("OTHER", "60", close))')
  const r = createRunner(s)
  const bars = hourly.slice(0, 50)
  let other: Bar[] | null = null
  const env: RunEnv = { ...envs.hourly, security: () => other }
  const first = r.update(bars, env)
  expect(first.needs).toEqual([{ symbol: 'OTHER', interval: '1h' }])
  expect(first.plots[0].values.every((v) => Number.isNaN(v))).toBe(true)
  other = hourly.slice(0, 50).map((b) => ({ ...b, c: b.c * 2 }))
  const loaded = r.update(bars, env)
  expect(loaded.needs).toEqual([])
  expect(loaded.plots[0].values.at(-1)).toBe(hourly[49].c * 2)
  // the same array, changed in place
  other[49] = { ...other[49], c: 7 }
  expect(r.update(bars, env).plots[0].values.at(-1)).toBe(7)
  bars.push(hourly[50])
  other.push({ ...hourly[50], c: 8 })
  expect(r.update(bars, env)).toEqual(fresh(s, bars, env))
})
