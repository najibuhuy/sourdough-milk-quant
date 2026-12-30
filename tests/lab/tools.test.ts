import { expect, test } from 'bun:test'
import { evenly } from '../../src/components/lab/Charts'
import { alike, at, brief, column, held, matters, named, numbers, question, readList, show, typed, untyped, type Input, type Tool } from '../../src/lab/tools'

const inputs: Input[] = [
  { key: 'assets', label: 'Assets', type: 'assets' },
  { key: 'method', label: 'Method', type: 'choice', default: 'a', options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }] },
  { key: 'rate', label: 'Rate', type: 'rate', default: 0.05, when: { key: 'method', is: ['b'] } },
  { key: 'steps', label: 'Steps', type: 'integer', default: 100, when: { key: 'rate', is: [0.07] } },
]
const tool: Tool = { name: 't', group: 'g', label: 'T', about: '', inputs, outputs: [] }

test('an input that hangs on another counts only while that one says so', () => {
  expect(matters(inputs[2], inputs, {})).toBe(false)
  expect(matters(inputs[2], inputs, { method: 'b' })).toBe(true)
  // and one further along the chain only while the whole chain does
  expect(matters(inputs[3], inputs, { method: 'b', rate: 0.07 })).toBe(true)
  expect(matters(inputs[3], inputs, { method: 'a', rate: 0.07 })).toBe(false)
})

test('a question holds what was changed and matters, and no prices', () => {
  expect(question(tool, { method: 'b', rate: 0.07, assets: [1], steps: null })).toEqual({ method: 'b', rate: 0.07 })
  expect(question(tool, { rate: 0.07 })).toEqual({})
  expect(held(inputs[2], {})).toBe(0.05)
  expect(held(inputs[0], {})).toBeNull()
})

test('a box that may be empty stays empty, and says so to the backend', () => {
  const cap: Input = { key: 'cap', label: 'Cap', type: 'money', default: 100, empty: 'none' }
  const t: Tool = { ...tool, inputs: [cap, ...inputs] }
  expect(held(cap, {})).toBe(100)
  expect(held(cap, { cap: null })).toBeNull()
  expect(question(t, { cap: null })).toEqual({ cap: null })
  // one that may not goes back to its default
  expect(held(inputs[2], { rate: null })).toBe(0.05)
  expect(question(t, { method: 'b', rate: null })).toEqual({ method: 'b' })
})

test('rates are typed as percentages, without what binary fractions leave behind', () => {
  expect(typed(0.07, 'rate')).toBe('7')
  expect(untyped('7', 'rate')).toBe(0.07)
  expect(untyped('0.1', 'rate')).toBe(0.001)
  expect(untyped('', 'rate')).toBeNull()
  expect(untyped('x', 'number')).toBeNull()
  for (const r of [0.0725, 0.29, 0.57, 1.1, -0.035]) expect(untyped(typed(r, 'rate'), 'rate')).toBe(r)
})

test('lists are read with spaces, commas or lines between the numbers', () => {
  expect(readList('1, 2;3\n4  5', 'numbers')).toEqual([1, 2, 3, 4, 5])
  expect(readList('5%, 7.5', 'rates')).toEqual([0.05, 0.075])
  expect(readList('1, two', 'numbers')).toBeNull()
})

test('values are shown by what they are', () => {
  expect(show(0.1234, 'rate')).toBe('12.34%')
  expect(show(0.000042, 'rate')).toBe('0.0042%')
  expect(show(1234567.891, 'money')).toBe('1,234,567.89')
  expect(show(10.450584, 'money')).toBe('10.4506')
  expect(show(-0, 'money')).toBe('0')
  expect(show(-0.00001, 'rate')).toBe('-0.0010%')
  expect(show(0.0000012, 'number')).toBe('1.20e-6')
  expect(show(252, 'integer')).toBe('252')
  expect(show(null, 'money')).toBe('—')
  expect(show(false, 'boolean')).toBe('No')
  expect(show([0.05, 0.1], 'rate')).toBe('5%, 10%')
  expect(show(0, 'rate')).toBe('0%')
  expect(brief(2_500_000_000, 'money')).toBe('2.5B')
  expect(brief(-1_200_000, 'money')).toBe('-1.2M')
})

test('a column is written alike', () => {
  const by = (v: number[], k?: 'money' | 'rate' | 'number') => v.map(alike(v, k))
  expect(by([49.5, 56.9525, 64.746], 'money')).toEqual(['49.50', '56.95', '64.75'])
  expect(by([1, 1.0812], 'money')).toEqual(['1.0000', '1.0812'])
  expect(by([10, 55, -0], 'money')).toEqual(['10', '55', '0'])
  expect(by([0.1, 0.095], 'rate')).toEqual(['10.0%', '9.5%'])
  // where a value would round away to nothing, each is written for itself
  expect(by([0.0001234, 2], 'number')).toEqual(['0.00012', '2'])
  expect([1, null].map(alike([1, null], 'money'))).toEqual(['1', '—'])
})

test('results are found by path, in lists of rows and in rows of lists', () => {
  const d = { a: { b: [{ x: 1, y: { z: 2 } }, { x: null, y: { z: 3 } }] }, c: { x: [1, 2], y: ['p', 'q'] }, w: { BBCA: 0.4, TLKM: 0.6 } }
  expect(at(d, 'a.b.1.y.z')).toBe(3)
  expect(at(d, 'a.nothing.here')).toBeUndefined()
  expect(at(d, '')).toBe(d)
  expect(numbers(at(d, 'a.b'), 'x')).toEqual([1, null])
  expect(numbers(at(d, 'a.b'), 'y.z')).toEqual([2, 3])
  expect(column(d.c, 'y')).toEqual(['p', 'q'])
  expect(named(d.w, { key: 'w', label: '', show: 'bars' })).toEqual([['BBCA', 0.4], ['TLKM', 0.6]])
  expect(named([{ id: 'A', v: 1 }], { key: '', label: '', show: 'bars', name: 'id', value: 'v' })).toEqual([['A', 1]])
})

test('the points named under a chart are evenly apart, with the first and the last', () => {
  expect(evenly(11, 8)).toEqual([0, 2, 4, 6, 8, 10])
  expect(evenly(30, 8)).toEqual([0, 5, 10, 15, 20, 25, 29])
  expect(evenly(22, 8)).toEqual([0, 3, 6, 9, 12, 15, 18, 21])
  // too near to its neighbour to name both
  expect(evenly(1002, 8)).toEqual([0, 143, 286, 429, 572, 715, 858, 1001])
  expect(evenly(17, 6)).toEqual([0, 4, 8, 12, 16])
  expect(evenly(18, 6)).toEqual([0, 4, 8, 12, 17])
  expect(evenly(1000, 2)).toEqual([0, 999])
  expect(evenly(2, 8)).toEqual([0, 1])
})
