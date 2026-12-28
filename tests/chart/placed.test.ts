import { describe, expect, test } from 'bun:test'
import { paintFill, type Frame } from '../../src/chart/paint'
import { placed, plotAs } from '../../src/chart/placed'
import { compile, createRunner } from '../../src/pine/index'
import type { Bar, RunEnv } from '../../src/pine/types'

const H = 3_600_000
const bars: Bar[] = Array.from({ length: 10 }, (_, i) => ({ t: Date.UTC(2024, 0, 1) + i * H, o: 100 + i, h: 102 + i, l: 99 + i, c: 101 + i, v: 10 }))
const env: RunEnv = { symbol: 'BINANCE:BTCUSDT', interval: '1h', mintick: 0.01, timezone: 'UTC', type: 'crypto', currency: 'USDT' }

function run(head: string, body: string, inputs: RunEnv['inputs'] = {}) {
  const r = compile(`//@version=6\n${head}\n${body}`)
  if (!r.ok) throw new Error(JSON.stringify(r.errors))
  return { script: r.script, res: createRunner(r.script).update(bars, { ...env, inputs }) }
}

describe('where a script’s results go', () => {
  test('a script over the candles has all of it there, and no pane', () => {
    const { script, res } = run('indicator("x", overlay = true)', 'a = plot(close)\nb = plot(open)\nfill(a, b, color.red)\nhline(5)\nbgcolor(color.blue)')
    const over = placed(script, res, true)
    expect(over?.plots.length).toBe(2)
    expect(over?.fills.length).toBe(1)
    expect(over?.hlines.length).toBe(1)
    expect(over?.bg.length).toBe(1)
    expect(placed(script, res, false)).toBeNull()
  })
  test('a script with a pane of its own has nothing over the candles unless it says so', () => {
    const { script, res } = run('indicator("x")', 'plot(close)\nhline(5)\nbgcolor(color.blue)')
    expect(placed(script, res, true)).toBeNull()
    const own = placed(script, res, false)
    expect([own?.plots.length, own?.hlines.length, own?.bg.length]).toEqual([1, 1, 1])
  })
  test('force_overlay sends some of it over the candles', () => {
    const { script, res } = run('indicator("x")', [
      'plot(close - open, "own")', 'a = plot(high, "top", force_overlay = true)', 'b = plot(low, "low", force_overlay = true)', 'fill(a, b, color.red)',
      'plotshape(close > open, "mark", force_overlay = true)', 'bgcolor(color.new(color.blue, 80), force_overlay = true)', 'hline(1)',
      'if barstate.islast', '    label.new(bar_index, high, "over", force_overlay = true)', '    label.new(bar_index, 1, "own")',
      '    line.new(0, 1, 5, 1)', '    box.new(0, 105, 5, 100, force_overlay = true)',
    ].join('\n'))
    const [over, own] = [placed(script, res, true), placed(script, res, false)]
    expect(over?.plots.map((p) => p.def.title)).toEqual(['top', 'low'])
    expect(own?.plots.map((p) => p.def.title)).toEqual(['own'])
    expect([over?.fills.length, own?.fills.length]).toEqual([1, 0])
    expect([over?.shapes.length, own?.shapes.length]).toEqual([1, 0])
    expect([over?.hlines.length, own?.hlines.length]).toEqual([0, 1])
    expect([over?.bg.length, own?.bg.length]).toEqual([1, 0])
    expect([over?.drawings.labels[0].text, own?.drawings.labels[0].text]).toEqual(['over', 'own'])
    expect([over?.drawings.boxes.length, own?.drawings.boxes.length]).toEqual([1, 0])
    expect([over?.drawings.lines.length, own?.drawings.lines.length]).toEqual([0, 1])
  })
  test('a plot’s offset follows the input it is made from', () => {
    const { script, res } = run('indicator("x", overlay = true)', 'n = input.int(3, "Shift")\nplot(close, offset = n)', {})
    const key = script.inputs[0].id
    expect(plotAs(script.plots[0], res.plots[0]).offset).toBe(3)
    const other = createRunner(script).update(bars, { ...env, inputs: { [key]: -2 } })
    expect(plotAs(script.plots[0], other.plots[0]).offset).toBe(-2)
    expect(placed(script, other, true)?.plots[0].def.offset).toBe(-2)
  })
})

/** A canvas that writes down what is filled with which gradient. */
function paper() {
  const did: { stops: [number, string][]; span: [number, number]; xs: number[]; clip: number[] }[] = []
  let xs: number[] = []
  let clip: number[] = []
  const c = {
    fillStyle: '' as unknown,
    beginPath: () => { xs = [] },
    lineTo: (x: number) => { xs.push(x) },
    closePath: () => {}, save: () => {}, restore: () => {}, clip: () => {}, rect: (...r: number[]) => { clip = r },
    createLinearGradient: (_x0: number, y0: number, _x1: number, y1: number) => {
      const g = { stops: [] as [number, string][], span: [y0, y1] as [number, number], addColorStop: (at: number, col: string) => { g.stops.push([at, col]) } }
      return g
    },
    fill: () => {
      const g = c.fillStyle as { stops: [number, string][]; span: [number, number] }
      did.push(typeof c.fillStyle === 'string' ? { stops: [[0, c.fillStyle]], span: [0, 0], xs, clip } : { stops: g.stops, span: g.span, xs, clip })
    },
  }
  return { c: c as unknown as CanvasRenderingContext2D, did }
}
const frame = (n: number) => ({ from: 0, to: n, x: (i: number) => i * 10, y: (v: number) => 200 - v }) as unknown as Frame
const all = <T,>(v: T, n = 5) => Array.from({ length: n }, () => v)

describe('a gradient fill', () => {
  const paint = (g: { top: number[]; bottom: number[]; topColor: (string | null)[]; bottomColor: (string | null)[] }, a = all(50), b = all(20), shift: number | null = 0, own?: string) => {
    const { c, did } = paper()
    paintFill(c, frame(5), { id: 'f', title: '', a: 'a', b: 'b', color: null, gradient: g }, (i) => a[i] ?? NaN, (i) => b[i] ?? NaN, shift, own)
    return did
  }
  test('goes from its first value to its second, in one shape while they hold', () => {
    const did = paint({ top: all(100), bottom: all(0), topColor: all('#ff0000'), bottomColor: all('#0000ff') })
    expect(did.length).toBe(1)
    expect(did[0].span).toEqual([100, 200])
    expect(did[0].stops).toEqual([[0, '#ff0000'], [1, '#0000ff']])
    expect(Math.max(...did[0].xs)).toBe(40)
  })
  test('stays between its two values', () => {
    const [one] = paint({ top: all(40), bottom: all(30), topColor: all('#ff0000'), bottomColor: all('#0000ff') })
    expect(one.clip).toEqual([0, 160, 40, 10])
  })
  test('has the colours of the bar it goes to, where that bar was before a shift', () => {
    const topColor = ['#aaaaaa', '#bbbbbb', '#cccccc', '#dddddd', '#eeeeee']
    const g = { top: all(100), bottom: all(0), topColor, bottomColor: all('#000000') }
    expect(paint(g).map((s) => s.stops[0][1])).toEqual(['#bbbbbb', '#cccccc', '#dddddd', '#eeeeee'])
    expect(paint(g, [NaN, NaN, 50, 50, 50], [NaN, NaN, 20, 20, 20], 2).map((s) => s.stops[0][1])).toEqual(['#bbbbbb', '#cccccc'])
  })
  test('between levels is the last bar’s, everywhere', () => {
    const topColor = ['#aaaaaa', '#bbbbbb', '#cccccc', '#dddddd', '#eeeeee']
    const did = paint({ top: all(100), bottom: all(0), topColor, bottomColor: all('#000000') }, undefined, undefined, null)
    expect(did.map((s) => s.stops[0][1])).toEqual(['#eeeeee'])
  })
  test('takes the user’s colour, but only where the script gives one', () => {
    const did = paint({ top: all(100), bottom: all(0), topColor: [null, null, '#cccccc', '#cccccc', null], bottomColor: all(null) }, undefined, undefined, 0, '#123456')
    expect(did.map((s) => [s.stops[0][1], Math.min(...s.xs), Math.max(...s.xs)])).toEqual([['#123456', 10, 30]])
  })
  test('begins anew where the colours change, and leaves out bars without a value', () => {
    expect(paint({ top: all(100), bottom: all(0), topColor: ['#f00', '#f00', '#0f0', '#0f0', '#0f0'], bottomColor: all('#00f') }).length).toBeGreaterThan(1)
    const gap = paint({ top: all(100), bottom: all(0), topColor: all('#f00'), bottomColor: all('#00f') }, [50, 50, NaN, 50, 50])
    expect(gap.map((s) => [Math.min(...s.xs), Math.max(...s.xs)])).toEqual([[0, 10], [30, 40]])
  })
  test('no colour is clear, and with neither there is nothing', () => {
    const [one] = paint({ top: all(100), bottom: all(0), topColor: all('#ff0000'), bottomColor: all(null) })
    expect(one.stops[1][1]).not.toBe('#ff0000')
    expect(one.stops[1][1]).toMatch(/00$|, ?0\)$/)
    expect(paint({ top: all(100), bottom: all(0), topColor: all(null), bottomColor: all(null) }).length).toBe(0)
  })
  test('with both ends at one value there is nothing between them', () => {
    expect(paint({ top: all(30), bottom: all(30), topColor: all('#ff0000'), bottomColor: all('#0000ff') })).toEqual([])
  })
})

describe('a plain fill', () => {
  const plain = (colors: (string | null)[], a: number[], shift = 0, own?: string) => {
    const { c, did } = paper()
    paintFill(c, frame(a.length - 1), { id: 'f', title: '', a: 'a', b: 'b', color: null, colors }, (i) => a[i] ?? NaN, () => 0, shift, own)
    return did.map((s) => [s.stops[0][1], Math.min(...s.xs), Math.max(...s.xs)])
  }
  test('a shifted cloud keeps the colours of its bars, also past the last', () => {
    // three bars drawn two to the right: colours of bars 0, 1 and 2 at 2, 3 and 4
    expect(plain(['#a', '#a', '#b'], [NaN, NaN, 5, 5, 5, NaN], 2)).toEqual([['#a', 20, 40]])
    expect(plain(['#a', '#b', '#b'], [NaN, NaN, 5, 5, 5, NaN], 2)).toEqual([['#a', 20, 30], ['#b', 30, 40]])
  })
  test('the user’s colour does not fill what the script leaves open', () => {
    expect(plain(['#a', '#a', null, null], [5, 5, 5, 5], 0, '#f')).toEqual([['#f', 0, 20]])
  })
})
