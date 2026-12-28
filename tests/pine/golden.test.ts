import { expect, test } from 'bun:test'
import { BUILTIN_SCRIPTS, compile } from '../../src/pine/index'
import { barsOf, compareDecl, compareRun, load, runnerFor, type Case } from './golden'

// The port against what the Go engine itself made of the same scripts and
// bars (golden/, written by a generator that ran it).

/** Where the port means to differ, by part of the source; each must still
 *  differ, so that the list stays true. */
const deviations: [part: RegExp, why: string][] = [
  [/^x = alert\(\)$/m, 'the error is about the missing message, not what stands left of ='],
  [/^indicator\("x"\)\nx = strategy\.(cancel|close)_all\(\)$/m, 'the error is that this is no strategy'],
  [/^runtime\.error\(1\)$/m, 'the error is at the argument'],
  [/^x = (ta\.(max|min)|math\.round_to_mintick|str\.tostring|ticker\.new)\(\)$/m, 'a missing argument is an error, not na'],
  [/^x = strategy\.closedtrades\.entry_price\(\)$/m, 'worked out here, so its trade_num must be given; na there'],
  [/^x = label\.set_tooltip\(\)$/m, 'gives no value; a call left out there'],
  [/^x = syminfo\.(prefix|root)$/m, 'known here'],
  [/^var string G_FRACT = /m, 'a var that is never changed is fixed text here, as an input group'],
]

const sources = new Map(BUILTIN_SCRIPTS.map((s) => [s.key, s.source]))

function check(c: Case): { diffs: string[]; compared: number } {
  const src = c.src ?? sources.get(c.key!)
  if (src === undefined) return { diffs: ['no such script'], compared: 0 }
  const r = compile(src)
  if (!r.ok) {
    const [e] = r.errors
    if (!c.err) return { diffs: [`does not compile: ${e.line}:${e.col} ${e.message}`], compared: 0 }
    return { diffs: e.line === c.err[0] && e.col === c.err[1] ? [] : [`error at ${e.line}:${e.col} for ${c.err.join(':')}`], compared: 1 }
  }
  if (c.err) return { diffs: [`compiles; ${c.err.join(':')} there`], compared: 0 }
  const { run, inside } = runnerFor({ ...c, env: c.env ?? { ms: 3_600_000, period: '60' } }, r.script)
  const diffs = c.decl ? compareDecl(inside.s, c.decl) : []
  if (!c.bars) return { diffs, compared: 1 }
  run(barsOf(c.bars))
  const got = compareRun(inside.m, c.run ?? {}, c.step ?? 1)
  return { diffs: [...diffs, ...got.diffs], compared: got.compared }
}

for (const [file, atLeast] of [['scripts', 131], ['extra', 31], ['runs', 337], ['compile', 1089]] as const) {
  test(`${file}: the same as the Go engine`, () => {
    const cases = load(file + '.jsonl')
    expect(cases.length).toBe(atLeast)
    const wrong: string[] = []
    for (const c of cases) {
      const src = c.src ?? sources.get(c.key!) ?? ''
      const { diffs } = check(c)
      const meant = deviations.find(([part]) => part.test(src))
      if (meant && c.key !== undefined && !c.decl) continue // it shows in what is declared only
      if (meant && diffs.length === 0) wrong.push(`${c.n}: no longer differs (${meant[1]})`)
      if (!meant && diffs.length > 0) wrong.push(`${c.n}: ${diffs.slice(0, 3).join('; ')}`)
    }
    expect(wrong).toEqual([])
  }, 60_000)
}
