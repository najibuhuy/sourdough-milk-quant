import { describe, expect, test } from 'bun:test'
import { lineOf } from '../../src/chart/alerts'
import { defaultStyle } from '../../src/chart/drawings'
import { placeDays, sessionMs } from '../../src/chart/intraday'
import { barIndex } from '../../src/chart/transforms'
import type { Bar, Drawing } from '../../src/chart/types'

const H = 3_600_000
const flat = (t: number, c = 100, v = 1): Bar => ({ t, o: c, h: c, l: c, c, v })
const hours = (n: number) => Array.from({ length: n }, (_, i) => flat(i * H))
const line = (kind: string, a: [number, number], b: [number, number], extendR = false): Drawing => ({
  id: 'd', kind, points: [{ t: a[0] * H, p: a[1] }, { t: b[0] * H, p: b[1] }],
  style: { ...defaultStyle(kind), extendL: false, extendR },
})

describe('the line of an alert', () => {
  test('a ray goes on from the newest bar with its slope', () => {
    const l = lineOf(line('ray', [2, 100], [6, 108]), hours(11), '1h', false)
    expect(l).toMatchObject({ t: 10 * H, step: 2, until: null, log: false })
    expect(l?.p).toBeCloseTo(116)
  })
  test('drawn right to left, a trend line is the same line', () => {
    const a = lineOf(line('trend', [2, 100], [6, 108], true), hours(11), '1h', false)
    const b = lineOf(line('trend', [6, 108], [2, 100], true), hours(11), '1h', false)
    expect(b).toEqual(a)
  })
  test('one that ends ahead says until when, one that ended is none', () => {
    expect(lineOf(line('trend', [2, 100], [14, 124]), hours(11), '1h', false)?.until).toBe(14 * H)
    expect(lineOf(line('trend', [2, 100], [6, 108]), hours(11), '1h', false)).toBeNull()
    expect(lineOf(line('ray', [6, 108], [2, 100]), hours(11), '1h', false)).toBeNull()
    expect(lineOf(line('trend', [4, 100], [4, 108], true), hours(11), '1h', false)).toBeNull()
  })
  test('on a log scale it multiplies', () => {
    const l = lineOf(line('ray', [0, 100], [2, 400]), hours(4), '1h', true)
    expect(l?.step).toBeCloseTo(2)
    expect(l?.p).toBeCloseTo(800)
  })
  test('a weekend between the bars is no distance', () => {
    const bars = [0, 1, 2, 60, 61].map((h) => flat(h * H))
    const l = lineOf(line('ray', [0, 100], [2, 102]), bars, '1h', false)
    expect(l?.step).toBeCloseTo(1)
    expect(l?.p).toBeCloseTo(104)
  })
})

test('barIndex goes on past both ends', () => {
  const b = hours(3)
  expect([-2, 0, 0.5, 2, 5].map((h) => barIndex(b, h * H, H))).toEqual([-2, 0, 0.5, 2, 5])
  expect(barIndex([], 5, H)).toBe(0)
})

describe('a day by the minute', () => {
  test('sessions', () => {
    expect(sessionMs('0930-1600')).toBe(6.5 * H)
    expect(sessionMs('1800-1700')).toBe(23 * H)
    expect(sessionMs('24x7')).toBe(24 * H)
  })
  test('a day still trading leaves its rest empty; the average is by volume', () => {
    const got = { interval: '1h', bars: [flat(0, 100, 1), flat(H, 200, 3)] }
    const p = placeDays([{ t: 0, got }], '24x7')
    expect(p[1].x).toBeCloseTo(2 / 24)
    expect(p[1].avg).toBeCloseTo(175)
  })
  test('days are as wide as each other, and one not loaded stays empty', () => {
    const got = { interval: '1h', bars: [flat(48 * H), flat(71 * H)] }
    const p = placeDays([{ t: 24 * H, got: undefined }, { t: 48 * H, got }], '24x7')
    expect(p.map((x) => x.x)).toEqual([0.5 + 1 / 48, 1])
    expect(p[0].avg).toBe(100)
  })
  test('no volume, no average', () => {
    const p = placeDays([{ t: 0, got: { interval: '1h', bars: [flat(0, 1, 0)] } }], '24x7')
    expect(p[0].avg).toBeNaN()
  })
})
