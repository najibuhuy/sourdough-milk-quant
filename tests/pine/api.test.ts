import { describe, expect, test } from 'bun:test'
import { compile, createRunner } from '../../src/pine/index'
import type { Bar, RunEnv, RunResult, Script } from '../../src/pine/types'

const H = 3_600_000
const bar = (i: number, o: number, h: number, l: number, c: number, v = 10): Bar => ({ t: Date.UTC(2024, 0, 1) + i * H, o, h, l, c, v })
const rising = (n: number) => Array.from({ length: n }, (_, i) => bar(i, 100 + i, 102 + i, 99 + i, 101 + i))
const env: RunEnv = { symbol: 'BINANCE:BTCUSDT', interval: '1h', mintick: 0.01, timezone: 'UTC', type: 'crypto', currency: 'USDT' }

function script(body: string, head = '//@version=6\nindicator("x")'): Script {
  const r = compile(`${head}\n${body}`)
  if (!r.ok) throw new Error(JSON.stringify(r.errors))
  return r.script
}

const run = (body: string, bars = rising(10), more: Partial<RunEnv> = {}, head?: string): RunResult => createRunner(script(body, head)).update(bars, { ...env, ...more })

const problem = (src: string) => {
  const r = compile(src)
  return r.ok ? null : r.errors[0]
}

const ends = (r: RunResult) => r.plots.map((p) => p.values.at(-1))

/** What a text comes to on the last bar. */
const says = (expr: string, bars = rising(3), head?: string) => run(`if barstate.islast\n    log.info(${expr})\nplot(0)`, bars, {}, head).logs[0]?.message

describe('what compile tells of a script', () => {
  test('the declaration, inputs and plots', () => {
    const r = compile(`//@version=6
indicator("Long name", "Short", overlay = true, format = format.volume, precision = 2)
len = input.int(14, "Length", minval = 1, maxval = 50, step = 2, tooltip = "How many", group = "G", inline = "a")
src = input.source(hl2, "Source")
on = input.bool(true, "On")
col = input.color(color.new(#ff0000, 50), "Color")
mode = input.string("EMA", "Mode", options = ["SMA", "EMA"])
tf = input.timeframe("60", "Bars")
plot(ta.sma(src, len), "Average", on ? col : na, 3, offset = len)
hline(len * 2, "Level", color.gray, hline.style_dotted)
alertcondition(close > open, "Up", "Price {{close}}")`)
    if (!r.ok) throw new Error(JSON.stringify(r.errors))
    const { script: s } = r
    expect([s.kind, s.title, s.shortTitle, s.overlay, s.format, s.precision]).toEqual(['indicator', 'Long name', 'Short', true, 'volume', 2])
    expect(s.inputs.map((v) => [v.kind, v.title, v.def])).toEqual([
      ['int', 'Length', 14], ['source', 'Source', 'hl2'], ['bool', 'On', true], ['color', 'Color', 'rgba(255,0,0,0.502)'], ['string', 'Mode', 'EMA'], ['timeframe', 'Bars', '60'],
    ])
    expect(s.inputs[0]).toMatchObject({ min: 1, max: 50, step: 2, tooltip: 'How many', group: 'G', inline: 'a' })
    expect(s.inputs[4].options).toEqual([{ value: 'SMA', label: 'SMA' }, { value: 'EMA', label: 'EMA' }])
    expect(s.plots[0]).toMatchObject({ title: 'Average', width: 3, offset: 14 })
    expect(s.hlines[0]).toMatchObject({ title: 'Level', price: 28, style: 'dotted' })
    expect(s.alerts).toEqual([{ title: 'Up', message: 'Price {{close}}' }])
    expect(r.warnings).toEqual([])
  })

  test('inputs given are used, those out of bounds held to them, wrong ones left at the default', () => {
    const s = script('n = input.int(5, "n", minval = 2, maxval = 8)\nm = input.string("a", "m", options = ["a", "b"])\nplot(n)\nplot(str.length(m) + (m == "b" ? 10 : 0))')
    const [n, m] = s.inputs.map((v) => v.id)
    const at = (inputs: RunEnv['inputs']) => ends(createRunner(s).update(rising(2), { ...env, inputs }))
    expect(at({})).toEqual([5, 1])
    expect(at({ [n]: 7, [m]: 'b' })).toEqual([7, 11])
    expect(at({ [n]: 99, [m]: 'zzz' })).toEqual([8, 1])
    expect(at({ [n]: Number.NaN, [m]: 4 })).toEqual([5, 1])
  })

  test('a runner of a script that was copied, as to a worker', () => {
    const s = structuredClone(script('plot(close * 2)'))
    expect(ends(createRunner(s).update(rising(3), env))).toEqual([206])
  })
})

describe('errors say where', () => {
  const at = (body: string) => {
    const e = problem(`//@version=6\nindicator("x")\n${body}`)
    return e && [e.line, e.col, e.message]
  }
  test.each([
    ['plot(ta.sma(close))', 3, 6, 'length'],
    ['x = 1\nx = 2', 4, 1, 'already declared'],
    ['y := 2', 3, 1, 'not declared'],
    ['plot(foo)', 3, 6, 'Unknown name foo'],
    ['plot(ta.nothing(close))', 3, 6, 'Unknown function ta.nothing'],
    ['if close > open\n    plot(close)', 4, 5, 'plot'],
    ['plot(close', 3, 11, ''],
    ['x = "a" + 1\nplot(0)', 3, 9, 'Text and numbers'],
    ['import foo/bar/1\nplot(0)', 3, 1, 'Importing'],
    ['strategy.entry("a", strategy.long)\nplot(0)', 3, 1, 'strategy'],
    ['plot(request.financial("a", "b", "c"))', 3, 6, 'not supported'],
    ['a = array.from(1)\nplot(a.nothing())', 4, 6, 'nothing'],
  ])('%s', (body, line, col, part) => {
    const e = at(body)
    expect(e?.slice(0, 2)).toEqual([line, col])
    expect(e?.[2]).toContain(part)
  })

  test('nothing, or no declaration', () => {
    expect(problem('')).not.toBeNull()
    expect(problem('plot(close)')).not.toBeNull()
    expect(problem('//@version=6\nlibrary("x")')).not.toBeNull()
  })

  test('running into one stops the script and tells the bar and the line', () => {
    const r = run('a = array.new<float>()\nif bar_index == 4\n    a.get(3)\nplot(close)')
    expect(r.error).toMatchObject({ line: 5, col: 5 })
    expect(r.error?.message).toContain('bar 4')
    const own = run('if bar_index == 2\n    runtime.error("No volume here")\nplot(close)')
    expect(own.error?.message).toContain('No volume here')
  })

  test('and the next bars run again', () => {
    const s = script('if close > 105\n    runtime.error("high")\nplot(close)')
    const r = createRunner(s)
    expect(r.update(rising(10), env).error).not.toBeNull()
    const ok = r.update(rising(4), env)
    expect([ok.error, ok.plots[0].values]).toEqual([null, [101, 102, 103, 104]])
  })
})

describe('a script cannot hang or fill the page', () => {
  const stopped = (body: string, bars = rising(3)) => {
    const t = performance.now()
    const r = run(body, bars)
    return { error: r.error?.message ?? '', ms: performance.now() - t }
  }
  test('an endless loop', () => {
    const { error, ms } = stopped('i = 0\nwhile true\n    i += 1\nplot(i)')
    expect(error).toContain('without ending')
    expect(ms).toBeLessThan(6000)
  })
  test('loops in loops, over many bars', () => {
    const { error, ms } = stopped('s = 0.0\nfor i = 0 to 9000\n    for j = 0 to 9000\n        s += math.sin(i * j)\nplot(s)', rising(500))
    expect(error).not.toBe('')
    expect(ms).toBeLessThan(6000)
  }, 10_000)
  test('a function that calls itself', () => {
    expect(problem('//@version=6\nindicator("x")\nf(x) => f(x - 1)\nplot(f(3))')).not.toBeNull()
  })
  test('text that doubles', () => {
    expect(stopped('var s = "ab"\ns := s + s\nplot(str.length(s))', rising(60)).error).not.toBe('')
  })
  test('arrays that grow', () => {
    const { error, ms } = stopped('var a = array.new<float>()\nfor i = 0 to 9999\n    a.push(i)\nplot(a.size())', rising(500))
    expect(error).not.toBe('')
    expect(ms).toBeLessThan(6000)
  }, 10_000)
  test('arrays kept in a map of nothing', () => {
    expect(problem('//@version=6\nindicator("x")\nvar m = map.new<int, array<float>>()\nplot(0)')).not.toBeNull()
  })
  test('deep nesting', () => {
    expect(problem(`//@version=6\nindicator("x")\nplot(${'('.repeat(20_000)}1${')'.repeat(20_000)})`)).not.toBeNull()
  })
})

describe('what a run gives', () => {
  test('series by bar, na as NaN, colors as css', () => {
    const r = run('plot(close[1], "p", close > 105 ? color.red : na)\nbgcolor(close > 108 ? color.new(color.blue, 90) : na)\nbarcolor(color.lime)')
    expect(r.plots[0].values.slice(0, 3)).toEqual([Number.NaN, 101, 102])
    expect(r.plots[0].values.length).toBe(10)
    expect(r.plots[0].colors?.slice(4, 6)).toEqual([null, '#ff5252'])
    expect(r.bgcolor?.slice(7)).toEqual([null, 'rgba(33,150,243,0.098)', 'rgba(33,150,243,0.098)'])
    expect(r.barcolor?.[0]).toBe('#00e676')
  })

  test('drawings, at bar indexes', () => {
    const r = run(`if barstate.islast
    a = line.new(bar_index - 3, low, bar_index, high, color = color.red, width = 2, style = line.style_dashed, extend = extend.right)
    b = line.new(time[3], high, time, high, xloc.bar_time)
    linefill.new(a, b, color.new(color.red, 50))
    label.new(bar_index, high, "top", style = label.style_label_down, tooltip = "tip")
    box.new(bar_index - 2, high, bar_index, low, text = "b", bgcolor = na)
    t = table.new(position.top_right, 2, 2)
    t.cell(1, 0, "cell")`)
    const d = r.drawings
    expect(d.lines.map((l) => [l.x1, l.y1, l.x2, l.y2, l.style, l.width, l.extend])).toEqual([
      [6, 108, 9, 111, 'dashed', 2, 'right'], [6, 111, 9, 111, 'solid', 1, 'none'],
    ])
    expect(d.fills.length).toBe(1)
    expect(d.labels[0]).toMatchObject({ x: 9, y: 111, text: 'top', style: 'label_down', tooltip: 'tip' })
    expect(d.boxes[0]).toMatchObject({ left: 7, top: 111, right: 9, bottom: 108, text: 'b' })
    expect(d.tables[0]).toMatchObject({ position: 'top_right', cells: [{ col: 1, row: 0, text: 'cell' }] })
  })

  test('alerts', () => {
    const r = run('alertcondition(close > 108, "High", "m")\nif close == 103\n    alert("three")')
    expect(r.alertBars).toEqual([[8, 9]])
    expect(r.alertCalls).toEqual([{ bar: 2, message: 'three', closeOnly: false }])
  })

  test('no bars', () => {
    const r = run('plot(ta.sma(close, 5))\nplot(close[3])', [])
    expect([r.error, r.plots[0].values]).toEqual([null, []])
  })
})

describe('where the port does more than the Go engine', () => {
  test('conditions read true and false', () => {
    expect(says('str.tostring(close > open) + str.tostring(close < open) + str.format(" {0}", not (close > open))')).toBe('truefalse false')
    expect(says('str.tostring(barstate.islast and na(close[50]))')).toBe('true')
    expect(run('f(x) =>\n    [x > 101, x]\n[a, b] = f(close)\nvar bool c = false\nc := a\nif barstate.islast\n    log.info(str.tostring(a) + str.tostring(c[1]) + str.tostring(b))\nplot(0)', rising(3)).logs[0].message).toBe('truetrue103')
  })
  test('and what gives them back', () => {
    expect(says('str.tostring(nz(close > open)) + str.tostring(ta.valuewhen(close > 0, close < 0, 0)) + str.tostring(array.from(1, 2).includes(2)) + array.from(true, false).join("/")')).toBe('truefalsetruetrue/false')
    expect(says('str.tostring(close > open ? 1 : 0) + str.tostring((close > open ? 1 : 0) + 1)')).toBe('12')
  })
  test('arrays as text', () => {
    expect(says('str.tostring(array.from(1, 2.5, na))')).toBe('[1, 2.5, NaN]')
    expect(says('str.tostring(array.from("a", "b")) + str.tostring(array.from(true, false))')).toBe('[a, b][true, false]')
    expect(says('str.tostring(array.from(1.234, 2), "#.0")')).toBe('[1.2, 2.0]')
  })
  test('version 4: max and min of the numbers given', () => {
    const r = run('plot(max(close, 102.5))\nplot(min(change(close), 0))', rising(3), {}, '//@version=4\nstudy("x")')
    expect(ends(r)).toEqual([103, 0])
  })
  test('the time functions take a zone', () => {
    const r = run('plot(hour(time, "Asia/Jakarta"))\nplot(hour(time, "America/New_York"))\nplot(hour)', rising(1))
    expect(ends(r)).toEqual([7, 19, 0])
  })
  test("days begin in the exchange's zone", () => {
    const r = run('plot(timeframe.change("D") ? 1 : 0)', rising(24), { timezone: 'Asia/Jakarta' })
    expect(r.plots[0].values.flatMap((v, i) => (v === 1 && i > 0 ? [i] : []))).toEqual([17])
  })
  test('trades by number', () => {
    const r = run('if bar_index == 1\n    strategy.entry("L", strategy.long, qty = 2)\nif bar_index == 5\n    strategy.close("L")\nplot(strategy.closedtrades.entry_price(0))\nplot(strategy.closedtrades.profit(0))\nplot(strategy.closedtrades.size(0))\nplot(strategy.closedtrades.entry_price(1))\nif barstate.islast\n    log.info(strategy.closedtrades.entry_id(0))',
      rising(10), {}, '//@version=6\nstrategy("x")')
    expect(ends(r)).toEqual([102, 8, 2, Number.NaN])
    expect(r.logs[0].message).toBe('L')
  })
})

describe('a strategy', () => {
  const head = '//@version=6\nstrategy("x", initial_capital = 1000, default_qty_type = strategy.fixed, default_qty_value = 1)'

  test('the report', () => {
    const r = run('if bar_index == 1 or bar_index == 6\n    strategy.entry("L", strategy.long)\nif bar_index == 4\n    strategy.close("L", comment = "out")', rising(10), {}, head)
    const s = r.strategy!
    expect(s.trades.length).toBe(1)
    expect(s.trades[0]).toMatchObject({ side: 1, entryBar: 2, entryPrice: 102, exitBar: 5, exitPrice: 105, qty: 1, profit: 3 })
    expect(s.open.map((t) => [t.entryBar, t.entryPrice, t.exitBar, t.profit])).toEqual([[7, 107, -1, 3]])
    expect(s.fills.map((f) => [f.bar, f.price, f.side, f.entry])).toEqual([[2, 102, 1, true], [5, 105, -1, false], [7, 107, 1, true]])
    expect([s.totalTrades, s.wins, s.losses, s.winRate, s.netProfit]).toEqual([1, 1, 0, 100, 6])
    expect(s.equity.length).toBe(10)
    expect(s.equity.at(-1)).toBe(1006)
    expect(s.profitFactor).toBe(Number.POSITIVE_INFINITY)
  })

  test('an exit on the entry bar sees only what came after the fill', () => {
    // The stop at 95 is under the open bought at; the bar falls to it.
    const bars = [bar(0, 100, 101, 99, 100), bar(1, 100, 101, 99, 100), bar(2, 100, 104, 94, 103), bar(3, 103, 104, 102, 103)]
    const r = run('if bar_index == 1\n    strategy.entry("L", strategy.long)\n    strategy.exit("x", "L", stop = 95, limit = 110)', bars, {}, head)
    expect(r.strategy!.trades.map((t) => [t.entryBar, t.exitBar, t.exitPrice])).toEqual([[2, 2, 95]])
    // Bought at a stop of 102 on the way up: the low before it does not count.
    const up = [bar(0, 100, 101, 99, 100), bar(1, 100, 101, 99, 100), bar(2, 100, 104, 96, 103), bar(3, 103, 104, 102, 103)]
    const q = run('if bar_index == 1\n    strategy.entry("L", strategy.long, stop = 102)\n    strategy.exit("x", "L", stop = 97, limit = 110)', up, {}, head)
    expect(q.strategy!.trades.length).toBe(0)
    expect(q.strategy!.open.map((t) => [t.entryBar, t.entryPrice])).toEqual([[2, 102]])
  })

  test('Sharpe and Sortino, from the bars of the equity', () => {
    const wave = Array.from({ length: 400 }, (_, i) => bar(i, 100 + 9 * Math.sin(i / 7), 111, 89, 100 + 9 * Math.sin((i + 1) / 7)))
    const s = run('if bar_index % 11 == 0\n    strategy.entry("L", strategy.long)\nif bar_index % 11 == 7\n    strategy.close("L")', wave, {}, head).strategy!
    const rs = s.equity.slice(1).map((v, i) => v / s.equity[i] - 1)
    const mean = rs.reduce((a, b) => a + b) / rs.length
    const down = Math.sqrt(rs.reduce((a, r) => a + Math.min(r, 0) ** 2, 0) / rs.length)
    const sd = Math.sqrt(rs.reduce((a, r) => a + (r - mean) ** 2, 0) / rs.length)
    const year = Math.sqrt(365 * 24)
    expect(s.sortino / ((mean / down) * year)).toBeCloseTo(1, 2)
    expect(s.sharpe / ((mean / sd) * year)).toBeCloseTo(1, 2)
    expect(s.maxDrawdown).toBeCloseTo(-Math.min(...s.drawdown), 9)
  })

  test('from and to', () => {
    const body = 'strategy.entry("L", strategy.long)\nif bar_index % 3 == 2\n    strategy.close_all()'
    const bars = rising(30)
    const r = run(body, bars, { from: bars[10].t, to: bars[19].t }, head).strategy!
    expect(r.fills.length).toBeGreaterThan(2)
    expect(Math.min(...r.fills.map((f) => f.bar))).toBeGreaterThanOrEqual(10)
    expect(Math.max(...r.fills.filter((f) => f.entry).map((f) => f.bar))).toBeLessThanOrEqual(20)
  })
})

describe('request.security', () => {
  const days = Array.from({ length: 3 }, (_, i) => bar(i * 24, 10 + i, 11 + i, 9 + i, 10.5 + i))
  test('a bar of another market is seen once it has closed', () => {
    const bars = rising(50)
    const r = run('plot(request.security("NASDAQ:AAPL", "D", close))\nplot(request.security("NASDAQ:AAPL", "D", close, lookahead = barmerge.lookahead_on))', bars, {
      security: (need) => (need.symbol === 'NASDAQ:AAPL' && need.interval === '1d' ? days : null),
    })
    expect(r.plots[0].values.slice(22, 25)).toEqual([Number.NaN, 10.5, 10.5])
    expect(r.plots[1].values.slice(22, 25)).toEqual([10.5, 10.5, 11.5])
    expect(r.needs).toEqual([])
  })
  test('the same market at longer bars is made of the chart\'s, no bars asked for', () => {
    const r = run('plot(request.security(syminfo.tickerid, "240", close))', rising(12), { security: () => { throw new Error('asked') } })
    expect(r.plots[0].values.slice(2, 9)).toEqual([Number.NaN, 104, 104, 104, 104, 108, 108])
  })
  test('shorter bars', () => {
    const quarters = rising(4).flatMap((b) => [0, 1, 2, 3].map((k) => ({ ...b, t: b.t + (k * H) / 4, c: b.o + k })))
    const r = run('a = request.security_lower_tf(syminfo.tickerid, "15", close)\nplot(a.size())\nplot(a.sum())', rising(4), {
      security: (need) => (need.symbol === '' && need.interval === '15m' ? quarters : null),
    })
    expect(ends(r)).toEqual([4, 103 * 4 + 6])
  })
  test('without bars to be had', () => {
    const r = run('plot(request.security("OTHER", "D", close))', rising(5))
    expect(r.needs).toEqual([{ symbol: 'OTHER', interval: '1d' }])
    expect(r.error).toBeNull()
  })
})
