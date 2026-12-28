import { describe, expect, test } from 'bun:test'
import { treemap } from '../../src/chart/boards'
import { levelPrice, positionOf } from '../../src/chart/drawings'
import { parseInterval } from '../../src/chart/interval'
import { LAYOUTS, parseLayout, type Split } from '../../src/chart/layouts'
import { emaOf, rsiOf, smaOf } from '../../src/chart/native'
import { closedBy, paperStats, runBar, type PaperPosition, type PaperState } from '../../src/chart/replay'
import { fmtClock, fromLocal } from '../../src/chart/time'
import { anchoredVwap, heikinAshi, renko, volumeProfile } from '../../src/chart/transforms'
import type { Bar, Drawing } from '../../src/chart/types'

const H = 3_600_000
const bar = (t: number, o: number, h: number, l: number, c: number, v = 1): Bar => ({ t, o, h, l, c, v })

describe('layouts', () => {
  test('there are 41 of several charts, each with its row’s number of charts, once each', () => {
    expect(LAYOUTS.slice(1).flat()).toHaveLength(41)
    LAYOUTS.forEach((row, i) => {
      for (const { id } of row) {
        const seen: number[] = []
        const walk = (s: Split) => (s.chart >= 0 ? seen.push(s.chart) : s.kids.forEach(walk))
        const { root, count } = parseLayout(id)
        walk(root)
        expect(count).toBe(i + 1)
        expect(seen.sort()).toEqual(Array.from({ length: i + 1 }, (_, k) => k))
      }
    })
  })
})

describe('intervals as typed', () => {
  const cases: [string, string | null][] = [
    ['5', '5m'], ['60', '1h'], ['90', '90m'], ['240', '4h'], ['1440', '1d'], ['4h', '4h'], ['2D', '2d'],
    ['1M', '1M'], ['1m', '1m'], ['24h', '1d'], ['0700', null], ['2000', null], ['400d', null],
  ]
  for (const [typed, iv] of cases) test(`${typed} is ${iv}`, () => expect(parseInterval(typed)).toBe(iv))
})

describe('replay shows only what had closed', () => {
  const hours = Array.from({ length: 48 }, (_, i) => bar(i * H, 1, 2, 0, 1))
  test('an hour that is not over is left out', () => {
    expect(closedBy(hours, 10 * H, '1h')).toBe(10)
    expect(closedBy(hours, 10 * H + 1, '1h')).toBe(10)
    expect(closedBy(hours, 10 * H - 1, '1h')).toBe(9)
  })
  test('nor is the day it is in, which would tell its close', () => {
    const days = [bar(0, 1, 2, 0, 1), bar(24 * H, 1, 2, 0, 1)]
    expect(closedBy(days, 30 * H, '1d')).toBe(1)
    expect(closedBy(days, 48 * H, '1d')).toBe(2)
  })
})

describe('replay account', () => {
  const at = (side: 1 | -1, sl: number | null, tp: number | null): PaperState => {
    const p: PaperPosition = { id: 'p', side, qty: 2, entry: 100, entryT: 0, sl, tp }
    return { start: 1000, balance: 1000, fee: 0, positions: [p], trades: [], equity: [] }
  }
  test('a target closes with the profit', () => {
    const s = runBar(at(1, 90, 110), bar(H, 100, 112, 99, 111))
    expect(s.positions).toHaveLength(0)
    expect(s.trades[0]).toMatchObject({ exit: 110, reason: 'target', pnl: 20 })
    expect(s.balance).toBe(1020)
  })
  test('when one bar has both, the stop counts', () =>
    expect(runBar(at(1, 90, 110), bar(H, 100, 115, 85, 100)).trades[0]).toMatchObject({ exit: 90, reason: 'stop' }))
  test('an open past the stop fills at the open', () => {
    expect(runBar(at(1, 90, null), bar(H, 80, 85, 75, 84)).trades[0].exit).toBe(80)
    expect(runBar(at(-1, 110, null), bar(H, 120, 125, 118, 119)).trades[0]).toMatchObject({ exit: 120, pnl: -40 })
  })
  test('fees are taken both ways, and equity follows open positions', () => {
    const s = runBar({ ...at(1, null, 110), fee: 1 }, bar(H, 100, 110, 99, 105))
    expect(s.trades[0].pnl).toBeCloseTo(20 - 4.2)
    expect(runBar(at(1, null, null), bar(H, 100, 107, 99, 105)).equity[0].v).toBe(1010)
  })
  test('statistics', () => {
    const s = runBar(at(1, 90, 110), bar(H, 100, 112, 99, 111))
    expect(paperStats(s)).toMatchObject({ net: 20, trades: 1, winRate: 100, profitFactor: Infinity })
  })
})

describe('treemap', () => {
  const items = [6, 6, 4, 3, 2, 2, 1]
  const tiles = treemap(items, (v) => v, 0, 0, 6, 4)
  test('each area is its share, and none lie over another', () => {
    expect(tiles).toHaveLength(7)
    for (const t of tiles) expect(t.w * t.h).toBeCloseTo(t.item)
    for (const a of tiles) {
      expect(a.x + a.w).toBeLessThanOrEqual(6 + 1e-9)
      expect(a.y + a.h).toBeLessThanOrEqual(4 + 1e-9)
      for (const b of tiles) {
        if (a === b) continue
        const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
        const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
        expect(w > 1e-9 && h > 1e-9).toBe(false)
      }
    }
  })
  test('nothing from nothing', () => expect(treemap([0, 0], (v) => v, 0, 0, 5, 5)).toHaveLength(0))
})

describe('series', () => {
  const v = [1, 2, 3, 4, 5]
  test('averages', () => {
    expect(smaOf(v, 3).slice(2)).toEqual([2, 3, 4])
    expect(smaOf(v, 3)[1]).toBeNaN()
    expect(emaOf(v, 3)[4]).toBeCloseTo(4)
  })
  test('RSI of a rise is 100', () => expect(rsiOf(Array.from({ length: 30 }, (_, i) => i), 14)[29]).toBe(100))
  test('Heikin Ashi', () => {
    const [a, b] = heikinAshi([bar(0, 10, 14, 8, 12), bar(H, 12, 16, 11, 15)])
    expect(a.c).toBe(11)
    expect(b.o).toBe((a.o + a.c) / 2)
    expect(b.h).toBe(16)
  })
  test('Renko bricks are of one size and touch', () => {
    const { bars } = renko(Array.from({ length: 50 }, (_, i) => bar(i * H, 100 + i, 101 + i, 99 + i, 100.5 + i)), 5)
    expect(bars.length).toBeGreaterThan(5)
    for (const b of bars) expect(Math.abs(b.c - b.o)).toBeCloseTo(5)
  })
  test('anchored VWAP of a flat price is that price', () => {
    const r = anchoredVwap(Array.from({ length: 10 }, (_, i) => bar(i * H, 50, 50, 50, 50, i + 1)), 3 * H)
    expect(JSON.stringify(r)).toContain('50')
  })
  test('a volume profile keeps all the volume', () => {
    const bars = Array.from({ length: 40 }, (_, i) => bar(i * H, 100 + (i % 7), 104 + (i % 7), 98 + (i % 7), 101 + (i % 5), 10))
    const p = volumeProfile(bars, 0, 40, 24, 70)
    expect(p?.rows.reduce((s, r) => s + r.up + r.down, 0)).toBeCloseTo(400)
  })
})

describe('drawings', () => {
  const style = { color: '#fff', width: 1, dash: 'solid' as const, fill: '', text: '', fontSize: 12, extendL: false, extendR: false, account: 10_000, risk: 1 }
  test('a long position risks its share of the account', () => {
    const d: Drawing = { id: 'x', kind: 'long', style, points: [{ t: 0, p: 100 }, { t: 0, p: 110 }, { t: 0, p: 95 }, { t: 9, p: 100 }] }
    expect(positionOf(d)).toMatchObject({ qty: 20 })
  })
  test('fib levels run from the second point back to the first', () => {
    const d: Drawing = { id: 'x', kind: 'fib', style, points: [{ t: 0, p: 100 }, { t: 9, p: 200 }] }
    expect(levelPrice(d, 0)).toBe(200)
    expect(levelPrice(d, 1)).toBe(100)
    expect(levelPrice(d, 0.5)).toBe(150)
  })
})

describe('time zones', () => {
  test('a wall clock becomes its instant, on both sides of summer time', () => {
    expect(fromLocal(2026, 0, 15, 9, 30, 'America/New_York')).toBe(Date.UTC(2026, 0, 15, 14, 30))
    expect(fromLocal(2026, 6, 15, 9, 30, 'America/New_York')).toBe(Date.UTC(2026, 6, 15, 13, 30))
    expect(fmtClock(Date.UTC(2026, 6, 15, 2, 0), 'Asia/Jakarta')).toBe('09:00')
  })
})
