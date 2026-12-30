import { useState } from 'react'
import { fmtDate } from '../../chart/time'
import { alike, at, brief, column, isNumber, named, numbers, show, type Output } from '../../lab/tools'
import { candles, dated, LineChart, shade, type Along } from './Charts'

/** The prices a result is about, for the dates of its lines. */
export interface Rows {
  times: number[]
  interval: string
}

/** After the last colour they begin again, each time with other dashes. */
const DASHES = [undefined, '6 4', '2 3', '10 3 2 3']
const COLORS = ['var(--accent)', 'var(--s2)', 'var(--s3)', 'var(--s4)', 'var(--s5)', 'var(--s6)']

/** What a calculation gave, drawn as its catalogue entry says. */
export function Results({ outputs, data, rows }: { outputs: Output[]; data: unknown; rows: Rows | null }) {
  // Single figures that follow each other share a card.
  const parts: (Output | Output[])[] = []
  for (const o of outputs) {
    const v = at(data, o.key)
    if (v === null || v === undefined || (Array.isArray(v) && v.length === 0)) continue
    const last = parts[parts.length - 1]
    if (o.show) parts.push(o)
    else if (Array.isArray(last)) last.push(o)
    else parts.push([o])
  }
  return (
    <>
      {parts.map((p, i) => (Array.isArray(p) ? <Tiles key={i} outputs={p} data={data} big={i === 0 || !parts.slice(0, i).some(Array.isArray)} /> : <Shown key={i} o={p} data={data} rows={rows} />))}
    </>
  )
}

function Tiles({ outputs, data, big }: { outputs: Output[]; data: unknown; big: boolean }) {
  return (
    <section className={`card cw-stats${big ? ' big' : ''}`}>
      {outputs.map((o) => {
        const v = at(data, o.key)
        const long = typeof v === 'string' && v.length > 14
        return (
          <div key={o.key} title={o.about} className={long ? 'lab-long' : undefined}>
            <span>{o.label}</span>
            <b title={show(v, o.type)}>{typeof v === 'number' && Math.abs(v) >= 1e8 ? brief(v, o.type) : show(v, o.type)}</b>
          </div>
        )
      })}
    </section>
  )
}

function Shown({ o, data, rows }: { o: Output; data: unknown; rows: Rows | null }) {
  const v = at(data, o.key)
  if (o.show === 'note') {
    return <ul className="card lab-verdict">{(Array.isArray(v) ? v : [v]).map((t, i) => <li key={i}><span>{String(t)}</span></li>)}</ul>
  }
  if (o.show === 'line') return <Lines o={o} v={v} data={data} rows={rows} />
  return (
    <section className="card">
      <h3>{o.label}</h3>
      {o.about && <p className="lab-about">{o.about}</p>}
      {o.show === 'bars' ? <Bars o={o} v={v} /> : o.show === 'matrix' ? <Matrix o={o} v={v} data={data} /> : <Table o={o} v={v} dates={rows} />}
    </section>
  )
}

function along(o: Output, v: unknown, data: unknown, rows: Rows | null, n: number): Along {
  if (o.x === '@rows' && rows) {
    const first = o.first ? at(data, o.first) : 0
    return candles(rows.times, rows.interval, n, typeof first === 'number' ? first : 0)
  }
  const from = o.from ?? 1
  const plain: Along = { n, say: (i) => `step ${from + i}`, short: (i) => `${from + i}` }
  if (!o.x || o.x === '@rows') return plain
  const x = column(v, o.x)
  // "5" says little, "year 5" says what it is
  const what = /^[a-z][a-z_ ]*$/.test(o.x) && isNumber(o.x_type ?? 'number') ? `${o.x.replace(/_/g, ' ')} ` : ''
  const label = (i: number) => (o.x_type === 'time' && typeof x[i] === 'number' ? fmtDate(x[i], 'UTC').slice(4) : show(x[i], o.x_type))
  const xs = numbers(v, o.x)
  const rising = isNumber(o.x_type ?? 'number') && xs.length === n && n > 1 && xs.every((a, i) => a !== null && (i === 0 || a > (xs[i - 1] as number)))
  return { n, say: (i) => what + label(i), short: label, ...(rising ? { xs: xs as number[], num: (a: number) => brief(a, o.x_type) } : {}) }
}

function Lines({ o, v, data, rows }: { o: Output; v: unknown; data: unknown; rows: Rows | null }) {
  const lines = (o.lines ?? []).map((l) => ({ l, values: numbers(v, l.key) })).filter((x) => x.values.some((y) => y !== null))
  const n = Math.max(0, ...lines.map((x) => x.values.length))
  if (n < 2) return null
  const kind = lines[0].l.type ?? o.type
  return (
    <section className="card">
      <LineChart
        title={o.label} along={along(o, v, data, rows, n)} fmt={(y) => brief(y, kind)}
        whole={lines.every(({ l }) => (l.type ?? o.type) === 'integer')}
        lines={lines.map(({ l, values }, i) => ({ name: l.label, color: COLORS[i % COLORS.length], values, dash: DASHES[Math.floor(i / COLORS.length)] }))}
      />
      {o.about && <p className="lab-about">{o.about}</p>}
    </section>
  )
}

function More({ left, onMore }: { left: number; onMore: () => void }) {
  return left > 0 ? <button type="button" className="analyze-link cw-pad" onClick={onMore}>Show more ({left})</button> : null
}

function Bars({ o, v }: { o: Output; v: unknown }) {
  const [shown, setShown] = useState(40)
  const all = named(v, o)
  const most = Math.max(...all.map(([, x]) => Math.abs(x ?? 0)))
  const below = all.some(([, x]) => (x ?? 0) < 0)
  const text = alike(all.map(([, x]) => x), o.type)
  return (
    <div className="lab-scroll">
      <div className={`lab-bars${below ? ' both' : ''}`}>
        {all.slice(0, shown).map(([name, x], i) => (
          <div key={i}>
            <span className="cw-ell" title={name}>{name}</span>
            <i><s style={{ width: `${((Math.abs(x ?? 0) / (most || 1)) * (below ? 50 : 100)).toFixed(2)}%`, ...(below ? ((x ?? 0) < 0 ? { right: '50%', background: 'var(--down)' } : { left: '50%' }) : { left: 0 }) }} /></i>
            <b className="num">{text(x)}</b>
          </div>
        ))}
      </div>
      <More left={all.length - shown} onMore={() => setShown(shown + 100)} />
    </div>
  )
}

function Table({ o, v, dates }: { o: Output; v: unknown; dates: Rows | null }) {
  const [shown, setShown] = useState(60)
  const rows = Array.isArray(v) ? v : [v]
  // A column that no row fills has nothing to say.
  const columns = (o.columns ?? []).filter((c) => rows.some((r) => at(r, c.key) != null))
  // A row of the prices is shown by its date.
  const date = (x: unknown) => (typeof x !== 'number' ? '—' : dates && x < dates.times.length ? dated(dates.interval)(dates.times[x]) : `no. ${x + 1}`)
  const text = columns.map((c) => c.type === 'row' ? date : alike(rows.map((r) => at(r, c.key)), c.type))
  const right = (c: { key: string; type?: Output['type'] }) => (isNumber(c.type) || (!c.type && rows.some((r) => typeof at(r, c.key) === 'number')) ? 'num' : undefined)
  return (
    <div className="lab-scroll">
      <table className="table cw-table">
        <thead><tr>{columns.map((c) => <th key={c.key} className={right(c)}>{c.label}</th>)}</tr></thead>
        <tbody>{rows.slice(0, shown).map((r, i) => <tr key={i}>{columns.map((c, k) => <td key={c.key} className={right(c)}>{text[k](at(r, c.key))}</td>)}</tr>)}</tbody>
      </table>
      <More left={rows.length - shown} onMore={() => setShown(shown + 200)} />
    </div>
  )
}

function Matrix({ o, v, data }: { o: Output; v: unknown; data: unknown }) {
  const grid = (Array.isArray(v) ? v : []).map((r) => (Array.isArray(r) ? r.map((x) => (typeof x === 'number' ? x : null)) : []))
  const names = (path?: string, kind?: Output['type']) => {
    const n = path ? at(data, path) : null
    return Array.isArray(n) ? n.map((x) => show(x, kind)) : null
  }
  const down = names(o.rows, o.rows_type)
  const across = names(o.cols, o.cols_type) ?? (grid.length === grid[0]?.length ? down : null)
  const most = Math.max(...grid.flat().map((x) => Math.abs(x ?? 0)))
  const text = alike(grid.flat(), o.type)
  return (
    <div className="lab-scroll">
      <table className="lab-map">
        <thead><tr><th />{(grid[0] ?? []).map((_, i) => <th key={i} scope="col" className="num">{across?.[i] ?? i + 1}</th>)}</tr></thead>
        <tbody>
          {grid.map((r, j) => (
            <tr key={j}>
              <th scope="row">{down?.[j] ?? j + 1}</th>
              {r.map((x, i) => <td key={i} style={{ background: shade(x, most) }}>{x === null ? '' : Math.abs(x) >= 1e6 ? brief(x, o.type) : text(x)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
