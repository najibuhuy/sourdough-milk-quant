import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { BUILTIN_SCRIPTS, compile } from '../../src/pine/index'
import { matcher } from '../../src/pine/regex'

const first = (m: NonNullable<ReturnType<typeof matcher>>, s: string) => m(s, () => {})

const root = join(import.meta.dir, '..', '..')
const files = ['src/pine', 'tests/pine'].flatMap((dir) =>
  readdirSync(join(root, dir), { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name)),
)

test('everything is in English', () => {
  expect(files.length).toBeGreaterThan(60)
  const cjk = /[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/
  expect(files.filter((f) => cjk.test(readFileSync(f, 'utf8')))).toEqual([])
})

test("OpenBar's licence goes with it", () => {
  const text = readFileSync(join(root, 'src/pine/LICENSE-OpenBar'), 'utf8')
  expect(text).toContain('MIT License')
  expect(text).toContain('Copyright (c) 2026 margbug01')
  const own = files.filter((f) => /[\\/]src[\\/]pine[\\/]/.test(f) && f.endsWith('.ts') && !/(index|types)\.ts$/.test(f))
  expect(own.filter((f) => !readFileSync(f, 'utf8').includes('margbug01'))).toEqual([])
})

test('the scripts that come with it', () => {
  expect(BUILTIN_SCRIPTS.length).toBe(32)
  expect(new Set(BUILTIN_SCRIPTS.map((s) => s.key)).size).toBe(32)
  for (const s of BUILTIN_SCRIPTS) {
    const r = compile(s.source)
    expect([s.key, r.ok, r.ok ? r.warnings : r.errors]).toEqual([s.key, true, []])
    if (r.ok) expect(r.script.kind === 'strategy').toBe(s.category === 'strategy')
  }
})

test('no eval', () => {
  const src = files.filter((f) => f.includes('src') && f.endsWith('.ts')).map((f) => readFileSync(f, 'utf8')).join('\n')
  expect(src).not.toMatch(/\bnew Function\b|\beval\(/)
})

test('regular expressions: the first match, as the platform has it', () => {
  const cases: [string, string][] = [
    ['a+b', 'xaaab'], ['(a|ab)(c|bcd)', 'abcd'], ['[A-Z]{2,4}-\\d+', 'x BTC-20 ETH-19'], ['^\\s*(\\w+)', '  word two'], ['x*', 'aaa'], ['a.c', 'a\nc abc'],
    ['(?i)abc', 'xABc'], ['a{2}?a*', 'aaaa'], ['[^a-c]+', 'abcxyzabc'], ['\\bfoo\\b', 'afoo foo'], ['(?:ab)+?', 'ababab'], ['colou?r$', 'color colour'],
    ['[\\d.]+', 'v1.25'], ['', 'abc'],
  ]
  for (const [re, s] of cases) {
    const flags = re.startsWith('(?i)') ? 'i' : ''
    const m = matcher(re)
    expect(m).not.toBeNull()
    expect([re, first(m!, s)]).toEqual([re, new RegExp(re.replace('(?i)', ''), flags).exec(s)?.[0] ?? ''])
  }
  for (const re of ['a(?=b)', '(a)\\1', 'a++', '(', '[z-a]', 'a{3,1}']) expect([re, matcher(re)]).toEqual([re, null])
})

test('a regular expression cannot run away', () => {
  const t = performance.now()
  expect(first(matcher('(a+)+$')!, 'a'.repeat(5000) + 'b')).toBe('')
  expect(performance.now() - t).toBeLessThan(2000)
})
