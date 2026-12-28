import { useMemo, useRef, useState } from 'react'
import { compile } from '../../pine/index'
import { indicatorDef } from '../../chart/registry'
import { fetchScript } from '../../chart/scriptLink'
import { download, uid } from '../../chart/util'
import { session, toast, workspace } from '../../chart/workspace'
import { useStore } from '../../lib/tinyStore'
import { putOnChart } from './IndicatorDialogs'
import { errText, IconBtn, Modal } from './ui'

const close = () => session.set({ dialog: null })

const STARTER = `//@version=6
indicator("My script", overlay = true)
len = input.int(20, "Length", minval = 1)
ma = ta.sma(close, len)
plot(ma, "MA", color = close > ma ? color.teal : color.red, linewidth = 2)
`
const STRATEGY = `//@version=6
strategy("My strategy", overlay = true, initial_capital = 10000, default_qty_type = strategy.percent_of_equity, default_qty_value = 100, commission_value = 0.05)
fast = ta.ema(close, input.int(12, "Fast"))
slow = ta.ema(close, input.int(26, "Slow"))
if ta.crossover(fast, slow)
    strategy.entry("Long", strategy.long)
if ta.crossunder(fast, slow)
    strategy.close("Long")
plot(fast, "Fast", color.teal)
plot(slow, "Slow", color.orange)
`

const WORDS = /(\/\/.*)|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|(#[0-9a-fA-F]{6,8}\b|\b\d+(?:\.\d+)?(?:e[+-]?\d+)?\b)|\b(if|else|for|while|to|by|in|switch|var|varip|and|or|not|true|false|na|import|export|method|type|enum|break|continue|int|float|bool|string|color|series|simple|const|array|matrix|map)\b|\b([a-zA-Z_][\w.]*)(?=\s*\()/g
const KINDS = ['cm', 'st', 'nu', 'kw', 'fn']
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')

/** The source with its words marked, as HTML of escaped text only. */
function marked(src: string): string {
  let out = ''
  let at = 0
  for (const m of src.matchAll(WORDS)) {
    out += esc(src.slice(at, m.index))
    const k = m.slice(1).findIndex((g) => g !== undefined)
    out += `<span class="p-${KINDS[k]}">${esc(m[0])}</span>`
    at = m.index + m[0].length
  }
  return `${out}${esc(src.slice(at))}\n`
}

export function EditorDialog({ id, source }: { id: string | null; source?: string }) {
  const scripts = useStore(workspace, (s) => s.scripts)
  const [cur, setCur] = useState(id)
  const saved = scripts.find((s) => s.id === cur)
  const [src, setSrc] = useState(saved?.source ?? source ?? STARTER)
  const area = useRef<HTMLTextAreaElement>(null)
  const back = useRef<HTMLDivElement>(null)
  const file = useRef<HTMLInputElement>(null)
  const [link, setLink] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const result = useMemo(() => compile(src), [src])
  const html = useMemo(() => marked(src), [src])
  const lines = src.split('\n').length
  const notes = result.ok ? result.warnings : result.errors
  const dirty = src !== (saved?.source ?? source ?? STARTER)
  const bad = new Set(result.ok ? [] : result.errors.map((e) => e.line))

  const open = (next: string | null, text: string) => {
    if (dirty && !window.confirm('Leave the changes to this script?')) return
    setCur(next)
    setSrc(text)
  }
  const save = (): string => {
    const name = result.ok ? result.script.title : (saved?.name ?? 'Unfinished script')
    const key = cur ?? uid()
    const one = { id: key, name, source: src, updated: Date.now() }
    workspace.set((s) => ({ scripts: cur && saved ? s.scripts.map((x) => (x.id === key ? one : x)) : [...s.scripts, one] }))
    setCur(key)
    toast(result.ok ? `${name} saved` : 'Saved, but it does not compile yet', !result.ok)
    return key
  }
  const goLine = (line: number) => {
    const el = area.current
    if (!el || !line) return
    const from = src.split('\n').slice(0, line - 1).reduce((n, l) => n + l.length + 1, 0)
    el.focus()
    el.setSelectionRange(from, from + (src.split('\n')[line - 1]?.length ?? 0))
    el.scrollTop = Math.max(0, (line - 6) * 18)
  }
  const type = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget
    if ((e.ctrlKey || e.metaKey) && e.key === 's') {
      e.preventDefault()
      save()
    } else if (e.key === 'Tab') {
      e.preventDefault()
      const [a, b] = [el.selectionStart, el.selectionEnd]
      const from = src.lastIndexOf('\n', a - 1) + 1
      if (a === b && !e.shiftKey) document.execCommand('insertText', false, '    ')
      else {
        const block = src.slice(from, b)
        const next = e.shiftKey ? block.replace(/^ {1,4}/gm, '') : block.replace(/^/gm, '    ')
        el.setSelectionRange(from, b)
        document.execCommand('insertText', false, next)
        el.setSelectionRange(from, from + next.length)
      }
    } else if (e.key === 'Enter') {
      // the next line starts where this one does, one step in after a block's head
      const from = src.lastIndexOf('\n', el.selectionStart - 1) + 1
      const line = src.slice(from, el.selectionStart)
      const pad = /^ */.exec(line)?.[0] ?? ''
      const head = /^\s*(if|else|for|while|switch|method|type|enum)\b/.test(line) || /=>\s*$/.test(line)
      e.preventDefault()
      document.execCommand('insertText', false, `\n${pad}${head ? '    ' : ''}`)
    }
  }
  return (
    <Modal
      title="Pine editor" onClose={() => { if (!dirty || window.confirm('Leave the changes to this script?')) close() }} wide="xl"
      foot={
        <>
          <span className={result.ok ? 'cw-dim' : 'cw-err'}>
            {result.ok ? `${result.script.kind === 'strategy' ? 'Strategy' : 'Indicator'} · compiles${notes.length ? `, ${notes.length} warning${notes.length > 1 ? 's' : ''}` : ''}` : `${notes.length} error${notes.length > 1 ? 's' : ''}`}
          </span>
          <span className="cw-grow" />
          <button type="button" className="run-btn ghost" onClick={() => save()}>Save</button>
          <button type="button" className="run-btn" disabled={!result.ok} onClick={() => {
            const kind = `user:${save()}`
            putOnChart(kind)
            if (indicatorDef(kind)?.script?.kind === 'strategy') session.set({ bottom: 'strategy' })
            close()
          }}>Save and add to chart</button>
        </>
      }
    >
      <div className="cw-two">
        <div className="cw-cats">
          <button type="button" onClick={() => open(null, STARTER)}>+ Indicator</button>
          <button type="button" onClick={() => open(null, STRATEGY)}>+ Strategy</button>
          <button type="button" onClick={() => file.current?.click()}>Import .pine…</button>
          <input ref={file} type="file" accept=".pine,.txt,text/plain" hidden onChange={(e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            f?.text().then((t) => open(null, t)).catch((err) => toast(errText(err), true))
          }} />
          <button type="button" aria-expanded={link !== null} onClick={() => setLink(link === null ? '' : null)}>From a link…</button>
          {link !== null && (
            <form className="cw-link" onSubmit={(e) => {
              e.preventDefault()
              setBusy(true)
              fetchScript(link)
                .then((t) => {
                  open(null, t)
                  setLink(null)
                })
                .catch((err) => toast(errText(err), true))
                .finally(() => setBusy(false))
            }}>
              <input autoFocus className="trade-input" type="url" placeholder="https://gist.github.com/…" aria-label="Link to a script" title="A file on GitHub, or a Gist" value={link} onChange={(e) => setLink(e.target.value)} />
              <button type="submit" className="run-btn" disabled={busy || !link.trim()}>{busy ? 'Reading…' : 'Read'}</button>
            </form>
          )}
          <button type="button" onClick={() => void navigator.clipboard.writeText(src).then(() => toast('Script copied'), () => toast('The browser does not allow copying from this page', true))}>Copy this script</button>
          <h4>My scripts</h4>
          {scripts.map((s) => (
            <span key={s.id} className="cw-iv">
              <button type="button" className={s.id === cur ? 'on' : ''} onClick={() => open(s.id, s.source)}>{s.name}</button>
              <IconBtn icon="download" size={12} label={`Export ${s.name}`} onClick={() => download(`${s.name.replace(/[^\w -]/g, '')}.pine`, new Blob([s.source], { type: 'text/plain' }))} />
              <IconBtn icon="trash" size={12} label={`Delete ${s.name}`} onClick={() => {
                if (!window.confirm(`Delete ${s.name}? It also leaves the charts it is on.`)) return
                workspace.set((w) => ({
                  scripts: w.scripts.filter((x) => x.id !== s.id),
                  layout: { ...w.layout, cells: w.layout.cells.map((c) => (c.indicators.some((x) => x.kind === `user:${s.id}`) ? { ...c, indicators: c.indicators.filter((x) => x.kind !== `user:${s.id}`) } : c)) },
                }))
                if (cur === s.id) setCur(null)
              }} />
            </span>
          ))}
          {scripts.length === 0 && <span className="cw-dim">None yet</span>}
        </div>
        <div>
          <div className="cw-editor">
            <div ref={back} className="cw-code-back" aria-hidden="true">
              <pre className="cw-gutter">{Array.from({ length: lines }, (_, i) => <span key={i} className={bad.has(i + 1) ? 'bad' : ''}>{i + 1}{'\n'}</span>)}</pre>
              <pre className="cw-code" dangerouslySetInnerHTML={{ __html: html }} />
            </div>
            <textarea
              ref={area} autoFocus spellCheck={false} wrap="off" value={src} aria-label="Pine source"
              onChange={(e) => setSrc(e.target.value)} onKeyDown={type}
              onScroll={(e) => {
                if (back.current) back.current.style.transform = `translate(${-e.currentTarget.scrollLeft}px, ${-e.currentTarget.scrollTop}px)`
              }}
            />
          </div>
          <div className="cw-problems">
            {notes.map((n, i) => (
              <button key={i} type="button" className={result.ok ? 'cw-dim' : 'cw-err'} onClick={() => goLine(n.line)}>
                {n.line ? `line ${n.line}: ` : ''}{n.message}
              </button>
            ))}
          </div>
        </div>
      </div>
    </Modal>
  )
}
