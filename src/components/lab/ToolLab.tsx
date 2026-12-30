import { useEffect, useMemo, useRef, useState } from 'react'
import { INTERVALS, intervalName } from '../../chart/interval'
import { ask } from '../../lab/api'
import { held, matters, PRICES, question, readList, tidy, typed, untyped, type Input, type Kind, type Tool, type Values } from '../../lab/tools'
import { errText } from '../chart/ui'
import { MarketPicker } from './MarketPicker'
import { Results, type Rows } from './Results'

interface Market {
  ids: string[]
  benchmark: string[]
  interval: string
  bars: number
}
interface Kept {
  tool: string
  market: Market
  values: Record<string, Values>
}

const START: Market = { ids: ['IDX:BBCA', 'IDX:BBRI', 'IDX:BMRI', 'IDX:TLKM', 'IDX:ASII', 'IDX:UNVR'], benchmark: ['IDX:COMPOSITE'], interval: '1d', bars: 1000 }
const MOST = 20

type Answer = { result: unknown; times?: number[]; interval?: string }

/** A set of calculators: a list to choose from, the form of the chosen one and
 *  what it gave. */
export function ToolLab({ area, tools }: { area: string; tools: Tool[] }) {
  const KEY = `quant.lab.${area}`
  const [kept, setKept] = useState<Kept>(() => {
    const first: Kept = { tool: tools[0].name, market: START, values: {} }
    try {
      const old = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Kept>
      return { ...first, ...old, market: { ...START, ...old.market } }
    } catch {
      return first
    }
  })
  useEffect(() => localStorage.setItem(KEY, JSON.stringify(kept)), [KEY, kept])
  const [find, setFind] = useState('')
  const [answer, setAnswer] = useState<{ tool: string; d: Answer } | null>(null)
  const [stale, setStale] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const turn = useRef(0)

  const chosen = tools.find((x) => x.name === kept.tool) ?? tools[0]
  // The backend counts the candles in a year itself.
  const t = useMemo(() => {
    if (!chosen.inputs.some((i) => PRICES.includes(i.type))) return chosen
    return { ...chosen, inputs: chosen.inputs.map((i) => (i.key === 'per_year' || i.key === 'periods_per_year' ? { ...i, default: null } : i)) }
  }, [chosen])
  const values = kept.values[t.name] ?? {}
  const { market } = kept
  const priced = t.inputs.filter((i) => PRICES.includes(i.type))
  const single = priced.length > 0 && priced.every((i) => i.type === 'bars' || i.type === 'series') && priced.some((i) => i.type === 'bars')
  const needs = priced.some((i) => i.type !== 'series' && i.required)
  const ids = single ? market.ids.slice(0, 1) : market.ids
  const groups = useMemo(() => {
    const words = find.toLowerCase().split(/\s+/).filter(Boolean)
    const has = tools.filter((x) => words.every((w) => `${x.group} ${x.label} ${x.about}`.toLowerCase().includes(w)))
    return [...new Set(has.map((x) => x.group))].map((g) => [g, has.filter((x) => x.group === g)] as const)
  }, [tools, find])

  const change = (p: Partial<Kept>) => {
    setKept((k) => ({ ...k, ...p }))
    setStale(true)
  }
  const put = (key: string, v: unknown) => {
    const { [key]: _, ...rest } = values
    change({ values: { ...kept.values, [t.name]: v === null || v === undefined ? rest : { ...rest, [key]: v } } })
  }

  const run = async () => {
    const mine = ++turn.current
    setBusy(true)
    setErr(null)
    try {
      const wants = priced.some((i) => i.type === 'series') && market.benchmark.length > 0
      const d = await ask<Answer>(`${area}/${t.name}`, {
        input: question(t, values),
        ...(priced.length > 0 ? { ids, interval: market.interval, bars: market.bars, benchmark: wants ? market.benchmark[0] : null } : {}),
      })
      if (mine !== turn.current) return
      setAnswer({ tool: t.name, d })
      setStale(false)
    } catch (e) {
      if (mine === turn.current) setErr(errText(e))
    }
    if (mine === turn.current) setBusy(false)
  }
  // A calculator that needs no prices starts with its example worked out.
  useEffect(() => {
    turn.current++
    setBusy(false)
    setErr(null)
    if (priced.length === 0) void run()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t.name])

  const pick = (name: string) => change({ tool: name })
  const rows: Rows | null = answer?.d.times ? { times: answer.d.times, interval: answer.d.interval ?? '1d' } : null
  const asked = t.inputs.filter((i) => !PRICES.includes(i.type) && matters(i, t.inputs, values))
  const wide = (i: Input) => i.type === 'table' || i.type === 'per_asset'
  return (
    <div className="lab-tools">
      <nav className="lab-list" aria-label="Calculators">
        <input className="trade-input" type="search" placeholder={`Find in ${tools.length}`} value={find} onChange={(e) => setFind(e.target.value)} />
        <div>
          {groups.map(([g, list]) => (
            <section key={g}>
              <h4>{g}</h4>
              {list.map((x) => <button key={x.name} type="button" className={x === chosen ? 'on' : ''} aria-current={x === chosen || undefined} onClick={() => pick(x.name)}>{x.label}</button>)}
            </section>
          ))}
          {groups.length === 0 && <div className="empty">Nothing found.</div>}
        </div>
      </nav>
      <div className="lab">
        <form
          className="card lab-form"
          onSubmit={(e) => {
            e.preventDefault()
            void run()
          }}
        >
          <select className="trade-input lab-choose" aria-label="Calculator" value={t.name} onChange={(e) => pick(e.target.value)}>
            {[...new Set(tools.map((x) => x.group))].map((g) => (
              <optgroup key={g} label={g}>{tools.filter((x) => x.group === g).map((x) => <option key={x.name} value={x.name}>{x.label}</option>)}</optgroup>
            ))}
          </select>
          <div>
            <h2 className="lab-title">{t.label}</h2>
            <p className="lab-about">{t.about}</p>
          </div>
          {priced.length > 0 && (
            <>
              <MarketPicker ids={ids} most={single ? 1 : MOST} onChange={(next) => change({ market: { ...market, ids: next } })} />
              <div className="lab-fields">
                <label>Candles of
                  <select className="trade-input" value={market.interval} onChange={(e) => change({ market: { ...market, interval: e.target.value } })}>
                    {INTERVALS.map((iv) => <option key={iv} value={iv}>{intervalName(iv)}</option>)}
                  </select>
                </label>
                <label>How many
                  <select className="trade-input" value={market.bars} onChange={(e) => change({ market: { ...market, bars: Number(e.target.value) } })}>
                    {[120, 250, 500, 1000, 2000, 4500].map((n) => <option key={n} value={n}>{n.toLocaleString('en-US')}</option>)}
                  </select>
                </label>
                {priced.filter((i) => i.type === 'series').map((i) => (
                  <div key={i.key} className="lab-against" title={i.about}><span>{i.label}</span><MarketPicker ids={market.benchmark} most={1} onChange={(next) => change({ market: { ...market, benchmark: next } })} /></div>
                ))}
              </div>
            </>
          )}
          {asked.some((i) => !wide(i)) && <div className="lab-fields">{asked.filter((i) => !wide(i)).map((i) => <Field key={`${t.name}.${i.key}`} i={i} v={held(i, values)} put={(v) => put(i.key, v)} />)}</div>}
          {asked.filter(wide).map((i) => (i.type === 'table'
            ? <TableField key={`${t.name}.${i.key}`} i={i} v={held(i, values)} put={(v) => put(i.key, v)} />
            : <PerAsset key={`${t.name}.${i.key}`} i={i} ids={ids} v={held(i, values)} put={(v) => put(i.key, v)} />))}
          <div className="cw-row wrap">
            <button type="submit" className="run-btn" disabled={busy || (needs && ids.length === 0)}>{busy ? 'Working…' : 'Calculate'}</button>
            {Object.keys(values).length > 0 && <button type="button" className="analyze-link" onClick={() => change({ values: { ...kept.values, [t.name]: {} } })}>Back to the example</button>}
            {stale && answer?.tool === t.name && !busy && <span className="cw-dim">The result below is from before your changes.</span>}
          </div>
        </form>
        {err && <div className="cw-err card">{err}</div>}
        {answer?.tool === t.name && !err && (
          <div className="lab" style={{ opacity: busy || stale ? 0.55 : 1 }}><Results key={t.name} outputs={t.outputs} data={answer.d.result} rows={rows} /></div>
        )}
      </div>
    </div>
  )
}

const unit = (k: Kind) => (k === 'rate' || k === 'rates' ? ', %' : '')

/** A number that may be left empty, which stands for its default. */
function NumberField({ i, v, put }: { i: Input; v: unknown; put: (v: number | null) => void }) {
  const [text, setText] = useState(typed(v, i.type))
  const typing = useRef(false)
  useEffect(() => {
    if (!typing.current) setText(typed(v, i.type))
  }, [v, i.type])
  const n = untyped(text, i.type)
  const wrong = text.trim() !== '' && (n === null || (i.min != null && n < i.min) || (i.max != null && n > i.max) || (i.type === 'integer' && !Number.isInteger(n)))
  const edge = (x?: number) => (x == null ? '' : typed(x, i.type))
  return (
    <input
      className="trade-input cw-num" type="number" step="any" inputMode="decimal" value={text} aria-invalid={wrong || undefined} aria-label={i.label}
      placeholder={i.empty ?? (i.default == null ? 'automatic' : undefined)}
      title={wrong ? `From ${edge(i.min) || 'any'} to ${edge(i.max) || 'any'}${i.type === 'integer' ? ', whole numbers' : ''}` : undefined}
      onFocus={() => (typing.current = true)}
      onBlur={() => {
        typing.current = false
        setText(typed(v, i.type))
      }}
      onChange={(e) => {
        setText(e.target.value)
        const x = untyped(e.target.value, i.type)
        if (e.target.value.trim() === '') put(null)
        else if (x !== null && (i.min == null || x >= i.min) && (i.max == null || x <= i.max) && (i.type !== 'integer' || Number.isInteger(x))) put(x)
      }}
    />
  )
}

/** A list typed into one box. */
function ListField({ i, v, put }: { i: Input; v: unknown; put: (v: unknown) => void }) {
  const say = () => (Array.isArray(v) ? v.map((x) => (i.type === 'rates' && typeof x === 'number' ? tidy(x * 100) : x)).join(', ') : '')
  const [text, setText] = useState(say)
  const typing = useRef(false)
  useEffect(() => {
    if (!typing.current) setText(say())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v])
  const read = (s: string) => (i.type === 'dates' ? s.split(/[\s,;]+/).filter(Boolean) : readList(s, i.type))
  return (
    <input
      className="trade-input lab-wide" value={text} aria-invalid={read(text) === null || undefined} placeholder={i.default == null ? 'none' : undefined} aria-label={i.label}
      onFocus={() => (typing.current = true)}
      onBlur={() => {
        typing.current = false
        setText(say())
      }}
      onChange={(e) => {
        setText(e.target.value)
        const list = read(e.target.value)
        if (list) put(list.length > 0 ? list : null)
      }}
    />
  )
}

/** The control for one input, without its label. */
function Control({ i, v, put }: { i: Input; v: unknown; put: (v: unknown) => void }) {
  switch (i.type) {
    case 'choice':
      return (
        <select className="trade-input" aria-label={i.label} value={String(v ?? '')} onChange={(e) => put(i.options?.find((o) => String(o.value) === e.target.value)?.value ?? null)}>
          {v == null && <option value="">Choose</option>}
          {i.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      )
    case 'boolean':
      return <input type="checkbox" aria-label={i.label} checked={v === true} onChange={(e) => put(e.target.checked)} />
    case 'date':
      return <input className="trade-input" type="date" aria-label={i.label} value={typeof v === 'string' ? v : ''} onChange={(e) => put(e.target.value || null)} />
    case 'text':
      return <input className="trade-input" aria-label={i.label} value={typeof v === 'string' ? v : ''} onChange={(e) => put(e.target.value || null)} />
    case 'numbers':
    case 'rates':
    case 'dates':
      return <ListField i={i} v={v} put={put} />
    default:
      return <NumberField i={i} v={v} put={put} />
  }
}

function Field({ i, v, put }: { i: Input; v: unknown; put: (v: unknown) => void }) {
  if (i.type === 'boolean') return <label className="cw-check" title={i.about}><Control i={i} v={v} put={put} /> {i.label}</label>
  return <label title={i.about}>{i.label}{unit(i.type)}<Control i={i} v={v} put={put} /></label>
}

function TableField({ i, v, put }: { i: Input; v: unknown; put: (v: unknown) => void }) {
  const rows = (Array.isArray(v) ? v : []) as Values[]
  const columns = i.columns ?? []
  const set = (k: number, key: string, x: unknown) => put(rows.map((r, j) => (j === k ? { ...r, [key]: x } : r)))
  const fresh = () => Object.fromEntries(columns.map((c) => [c.key, rows[rows.length - 1]?.[c.key] ?? c.default ?? null]))
  return (
    <div className="lab-table">
      <span className="cw-dim" title={i.about}>{i.label}</span>
      {rows.length > 0 && (
        <div className="lab-scroll">
          <table>
            <thead><tr>{columns.map((c) => <th key={c.key} title={c.about}>{c.label}{unit(c.type)}</th>)}<th /></tr></thead>
            <tbody>
              {rows.map((r, k) => (
                <tr key={k}>
                  {columns.map((c) => <td key={c.key}><Control i={c} v={held(c, r)} put={(x) => set(k, c.key, x)} /></td>)}
                  <td><button type="button" className="analyze-link" title="Take this row out" aria-label={`Take row ${k + 1} out`} onClick={() => put(rows.length > 1 ? rows.filter((_, j) => j !== k) : null)}>×</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {rows.length < (i.max_items ?? 200) && <button type="button" className="analyze-link" onClick={() => put([...rows, fresh()])}>+ Row</button>}
    </div>
  )
}

/** One number for each picked market. */
function PerAsset({ i, ids, v, put }: { i: Input; ids: string[]; v: unknown; put: (v: unknown) => void }) {
  const all = (v && typeof v === 'object' && !Array.isArray(v) ? v : {}) as Record<string, number>
  const of = i.of ?? 'number'
  return (
    <details>
      <summary title={i.about}>{i.label}{unit(of)}{Object.keys(all).length === 0 ? ': automatic' : ''}</summary>
      {i.about && <p className="lab-about">{i.about}</p>}
      <div className="lab-fields">
        {ids.map((id) => (
          <label key={id}>{id.slice(id.indexOf(':') + 1)}
            <NumberField
              i={{ key: id, label: id, type: of, min: i.min, max: i.max }} v={all[id] ?? null}
              put={(x) => {
                const { [id]: _, ...rest } = all
                const next = x === null ? rest : { ...rest, [id]: x }
                put(Object.keys(next).length > 0 ? next : null)
              }}
            />
          </label>
        ))}
      </div>
    </details>
  )
}
