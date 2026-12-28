import { describe, expect, test } from 'bun:test'
import { rampOf, wallSize } from '../../src/chart/heat'
import { niceStep, pairOf, Recorder } from '../../src/chart/live'
import { bigTrades, liqPlots, obiPlot, spotPerpPlots, spotPerpText } from '../../src/chart/liveplots'
import { Absorption, Icebergs, type MicroEvent, type Trade } from '../../src/chart/micro'
import { volumeZ } from '../../src/chart/native'
import type { Bar } from '../../src/chart/types'

const M = 60_000
const minutes = (n: number): Bar[] => Array.from({ length: n }, (_, i) => ({ t: i * M, o: 1, h: 1, l: 1, c: 1, v: 1 }))
const trades = (r: Recorder, list: Trade[]) => r.on('trades', { trades: list })

describe('the recorder', () => {
  test('begins after its first message, which may be of the past', () => {
    const r = new Recorder('X:A')
    trades(r, [[1000, 100, 5, 1], [2000, 100, 5, 1]])
    expect(r.secs).toEqual([])
    expect(r.since.trades).toBe(2000)
    trades(r, [[2500, 100, 2, 1], [2600, 100, 1, -1], [3100, 100, 1, -1]])
    expect(r.secs).toEqual([{ t: 2000, net: 100, vol: 300 }, { t: 3000, net: -100, vol: 100 }])
  })
  test('counts no trade twice when a reconnect sends some again', () => {
    const r = new Recorder('X:A')
    trades(r, [[0, 1, 1, 1]])
    trades(r, [[1000, 1, 1, 1], [9000, 1, 1, 1]])
    trades(r, [[1000, 1, 1, 1], [9000, 1, 1, 1], [9500, 1, 1, 1]])
    expect(r.secs.reduce((s, x) => s + x.vol, 0)).toBe(3)
  })
  test('keeps a minute’s largest trade of a side once it knows the average', () => {
    const r = new Recorder('X:A')
    trades(r, [[0, 10, 1, 1]])
    trades(r, Array.from({ length: 60 }, (_, i): Trade => [M + i, 10, 1, 1]))
    trades(r, [[M + 100, 10, 20, 1], [M + 200, 10, 30, 1], [M + 300, 10, 25, -1]])
    const got = bigTrades(r, minutes(3), M, 5)
    expect(got.map((b) => [b.bar, b.side, b.worth])).toEqual([[1, 1, 300], [1, -1, 250]])
    expect(bigTrades(r, minutes(3), M, 100)).toEqual([])
  })
  test('puts the columns it has into new rows when their height changes', () => {
    const r = new Recorder('X:A')
    r.on('book', { ts: 1000, step: 1, rows: [[10, 1], [11, 2], [20, 4]], obi: 0.5 })
    r.on('book', { ts: 2000, step: 10, rows: [[1, 9]], obi: 0.5 })
    expect(Array.from(r.cols[0].rows)).toEqual([1, 2])
    expect(Array.from(r.cols[0].qty)).toEqual([3, 4])
    expect(obiPlot(r, minutes(2), M, 'g', 'r')[0].values[0]).toBeCloseTo(0.5)
  })
  test('a liquidation told twice is one', () => {
    const r = new Recorder('X:A.P')
    const l = [M + 5, 100, 2, 1]
    r.on('liqs', { liqs: [l] })
    r.on('liqs', { liqs: [l, [M + 6, 100, 1, -1]] })
    r.since.liqs = M
    const [shorts, longs] = liqPlots(r, minutes(3), M)
    expect(shorts.values).toEqual([NaN, 100, 0])
    expect(longs.values).toEqual([NaN, -200, 0])
  })
})

test('spot and perpetual are added up from when both are known', () => {
  const [s, p] = [new Recorder('X:A'), new Recorder('X:A.P')]
  trades(s, [[0, 1, 1, 1]])
  trades(p, [[2000, 1, 1, 1]])
  trades(s, [[1000, 1, 50, 1], [M, 1, 10, 1]])
  trades(p, [[3000, 1, 4, -1], [M * 2, 1, 6, -1]])
  const [a, b] = spotPerpPlots(s, p, minutes(3), M)
  expect(a.values).toEqual([NaN, 10, 10])
  expect(b.values).toEqual([-4, -4, -10])
  expect(spotPerpText(s, p)).toBe('5 min: spot leads, opposite ways')
})

test('the other market of a pair', () => {
  expect(pairOf('BINANCE:BTCUSDT')).toBe('BINANCE:BTCUSDT.P')
  expect(pairOf('OKX:BTCUSDT.P')).toBe('OKX:BTCUSDT')
  expect(pairOf('US:AAPL')).toBeNull()
})

test('steps are round', () => {
  expect([9, 0.03, 100, 0.00012].map(niceStep)).toEqual([10, 0.05, 100, 0.0002])
})

describe('absorption', () => {
  const quiet = (a: Absorption, windows: number) => {
    for (let w = 0; w < windows; w++) a.onTrade([w * 10_000, 100 + w, 10, 1], 1)
  }
  test('heavy selling that a bid takes', () => {
    const a = new Absorption()
    quiet(a, 7)
    a.onTrade([70_000, 100, 40, -1], 1)
    a.onTrade([75_000, 101, 1, 1], 1)
    const [e] = a.onTrade([80_000, 101, 1, 1], 1)
    expect(e).toMatchObject({ kind: 'absorption', bid: true, price: 100, volume: 40, ratio: 4 })
  })
  test('is none when the price went through it, or before there is an average', () => {
    const a = new Absorption()
    quiet(a, 7)
    a.onTrade([70_000, 100, 40, -1], 1)
    a.onTrade([75_000, 97, 1, -1], 1)
    expect(a.onTrade([80_000, 97, 1, 1], 1)).toEqual([])
    const b = new Absorption()
    b.onTrade([0, 100, 40, -1], 1)
    expect(b.onTrade([10_000, 100, 1, 1], 1)).toEqual([])
  })
})

describe('icebergs', () => {
  const run = (refill: number): MicroEvent[] => {
    const i = new Icebergs()
    const top = (q: number) => ({ bids: [[99, 5]] as [number, number][], asks: [[100, q]] as [number, number][] })
    i.onTrade([0, 100, 4, 1], top(5))
    i.onBook(top(1))
    i.onBook(top(refill))
    i.onTrade([500, 100, 8, 1], top(refill))
    i.onBook(top(refill))
    expect(i.settle(1000, 1)).toEqual([]) // still at it
    return i.settle(5000, 1)
  }
  test('an offer that keeps refilling', () => {
    expect(run(5)).toMatchObject([{ kind: 'iceberg', bid: false, price: 100, volume: 12, ratio: 2.4, shown: 5 }])
  })
  test('one that did not is none', () => expect(run(1)).toEqual([]))
})

test('volume against the bars before', () => {
  const bars = [1, 3, 1, 3, 1, 3, 1, 3, 1, 3, 12].map((v, i) => ({ ...minutes(1)[0], t: i * M, v }))
  const z = volumeZ(bars, 10)
  expect(z[9]).toBeNaN()
  expect(z[10]).toBeCloseTo(10 / Math.sqrt(10 / 9))
})

test('colours end at the walls, and the ramp goes from clear to full', () => {
  const qty = Float32Array.from({ length: 100 }, (_, i) => i + 1)
  expect(wallSize([{ t: 0, rows: new Int32Array(100), qty }])).toBe(98)
  const r = rampOf([[0, 0, 0, 0, 0], [1, 200, 100, 50, 1]])
  expect(Array.from(r.slice(0, 4))).toEqual([0, 0, 0, 0])
  expect(Array.from(r.slice(-4))).toEqual([200, 100, 50, 255])
})
