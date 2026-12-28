import { useState } from 'react'
import { alertStore, createAlert, lineOf, OPS, SIDES, updateAlert, type AlertDraft } from '../../chart/alerts'
import { engines, useInfo } from '../../chart/bench'
import { INTERVALS, intervalName } from '../../chart/interval'
import type { AlertCondition, AlertOp, AlertSide } from '../../chart/types'
import { seriesOf } from '../../chart/feed'
import { activeCell, activeList, drawingsOf, listIds, patchSettings, session, toast, workspace } from '../../chart/workspace'
import { useStore } from '../../lib/tinyStore'
import { errText, IconBtn, Modal, NumField } from './ui'

const close = () => session.set({ dialog: null })
const local = (ms: number) => new Date(ms - new Date(ms).getTimezoneOffset() * 60_000).toISOString().slice(0, 16)

function Side({ side, set }: { side: AlertSide; set: (s: AlertSide) => void }) {
  const def = SIDES.find((s) => s.kind === side.kind)
  return (
    <>
      <select className="trade-input" aria-label="Value" value={side.kind} onChange={(e) => {
        const d = SIDES.find((s) => s.kind === e.target.value)
        if (d) set(d.period ? { kind: d.kind, period: d.period } : { kind: d.kind })
      }}>
        {SIDES.map((s) => <option key={s.kind} value={s.kind}>{s.label}</option>)}
      </select>
      {def?.period && <NumField value={side.period ?? def.period} min={2} max={500} step={1} width={70} onChange={(period) => set({ ...side, period })} />}
    </>
  )
}

/** Ask once, when somebody first wants to be told. */
export async function askNotify() {
  if (typeof Notification === 'undefined') return false
  const p = Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission
  patchSettings({ notify: p === 'granted' })
  return p === 'granted'
}

export function AlertDialog({ market, price, id, drawing }: { market: string; price: number | null; id?: number; drawing?: string }) {
  const old = useStore(alertStore, (s) => s.alerts.find((a) => a.id === id))
  const info = useInfo(market)
  const [draft, setDraft] = useState<AlertDraft>(() => {
    if (old) return { interval: old.interval, conditions: old.conditions, once: old.once, note: old.note, expires_at: old.expires_at }
    const c = activeCell()
    const w = workspace.get().layout
    const bars = c.id === market ? engines.get(w.active)?.bars : undefined
    const at = price ?? bars?.[bars.length - 1]?.c ?? 0
    const d = drawing ? drawingsOf(market).find((x) => x.id === drawing) : undefined
    const line = d && lineOf(d, seriesOf(market, c.interval).bars, c.interval, c.scale.log)
    if (d && line) {
      return {
        interval: c.interval, once: true, note: d.style.text, expires_at: null, drawing: d.id,
        conditions: [{ left: { kind: 'price' }, op: 'cross', right: line }],
      }
    }
    return {
      interval: c.interval, once: true, note: '', expires_at: null,
      conditions: [{ left: { kind: 'price' }, op: 'cross', value: Number(at.toFixed(info.decimals)) }],
    }
  })
  const [more, setMore] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const put = (p: Partial<AlertDraft>) => setDraft((d) => ({ ...d, ...p }))
  const cond = (i: number, c: AlertCondition) => put({ conditions: draft.conditions.map((x, k) => (k === i ? c : x)) })
  const onLine = draft.conditions.some((c) => c.right?.kind === 'line')
  const list = listIds(activeList(workspace.get().lists)).filter((x) => x !== market)
  const others = more.split(/[\s,;]+/).map((s) => s.trim().toUpperCase()).filter(Boolean)

  const save = async () => {
    setBusy(true)
    setErr(null)
    try {
      if (old) await updateAlert(old.id, { ...draft, active: true })
      else {
        await createAlert(others.length ? { ...draft, markets: [market, ...others] } : { ...draft, market })
        void askNotify()
      }
      toast(old ? 'Alert saved' : others.length ? `${others.length + 1} alerts created` : 'Alert created')
      close()
    } catch (e) {
      setErr(errText(e))
    }
    setBusy(false)
  }

  return (
    <Modal
      title={`${old ? 'Edit alert' : 'New alert'} · ${market}`} onClose={close} wide
      foot={
        <>
          {err && <span className="cw-err">{err}</span>}
          <span className="cw-grow" />
          <button type="button" className="run-btn ghost" onClick={close}>Cancel</button>
          <button type="button" className="run-btn" disabled={busy} onClick={() => void save()}>{old ? 'Save' : 'Create'}</button>
        </>
      }
    >
      <div className="cw-form">
        <p className="pair-note">The server watches this, so it fires with no page open. When there are several conditions, all must hold at once.{onLine && ' It follows the line candle by candle; move the line and it goes along.'}</p>
        {draft.conditions.map((c, i) => (
          <div key={i} className="cw-row wrap cw-cond">
            <Side side={c.left} set={(left) => cond(i, { ...c, left })} />
            <select className="trade-input" aria-label="Comparison" value={c.op} onChange={(e) => cond(i, { ...c, op: e.target.value as AlertOp })}>
              {OPS.filter((o) => i === 0 || !o.op.startsWith('cross')).map((o) => <option key={o.op} value={o.op}>{o.label}</option>)}
            </select>
            {c.right?.kind === 'line' ? <span>the drawn line</span> : (
              <>
                <select className="trade-input" aria-label="Against" value={c.right ? 'side' : 'value'} onChange={(e) =>
                  cond(i, e.target.value === 'side' ? { left: c.left, op: c.op, right: { kind: 'ema', period: 20 } } : { left: c.left, op: c.op, value: 0 })
                }>
                  <option value="value">a number</option><option value="side">another value</option>
                </select>
                {c.right ? <Side side={c.right} set={(right) => cond(i, { ...c, right })} /> : <NumField value={c.value ?? 0} width={130} onChange={(value) => cond(i, { ...c, value })} />}
              </>
            )}
            {draft.conditions.length > 1 && <IconBtn icon="x" size={13} label="Remove condition" onClick={() => put({ conditions: draft.conditions.filter((_, k) => k !== i) })} />}
          </div>
        ))}
        {draft.conditions.length < 4 && (
          <button type="button" className="analyze-link" onClick={() => put({ conditions: [...draft.conditions, { left: { kind: 'rsi', period: 14 }, op: 'below', value: 30 }] })}>And…</button>
        )}
        <label><span>Candles of</span>
          <select className="trade-input" value={draft.interval} disabled={onLine} title={onLine ? 'The line was drawn on these' : undefined} onChange={(e) => put({ interval: e.target.value })}>
            {[...new Set([...INTERVALS, draft.interval])].map((iv) => <option key={iv} value={iv}>{intervalName(iv)}</option>)}
          </select>
        </label>
        <label><span>Fires</span>
          <select className="trade-input" value={draft.once ? '1' : '0'} onChange={(e) => put({ once: e.target.value === '1' })}>
            <option value="1">Once</option><option value="0">Every time, at most once a minute</option>
          </select>
        </label>
        <label><span>Until</span>
          <span className="cw-row">
            <input type="checkbox" aria-label="Expires" checked={draft.expires_at !== null} onChange={(e) => put({ expires_at: e.target.checked ? Date.now() + 30 * 86_400_000 : null })} />
            {draft.expires_at === null ? <span className="cw-dim">no end</span> : (
              <input className="trade-input" type="datetime-local" value={local(draft.expires_at)} onChange={(e) => e.target.value && put({ expires_at: new Date(e.target.value).getTime() })} />
            )}
          </span>
        </label>
        <label><span>Note</span><input className="trade-input" value={draft.note} maxLength={200} onChange={(e) => put({ note: e.target.value })} placeholder="Shown when it fires" /></label>
        {!old && !onLine && <label><span>Also on</span><input className="trade-input" value={more} onChange={(e) => setMore(e.target.value)} placeholder="BINANCE:ETHUSDT, IDX:BBCA" /></label>}
        {!old && !onLine && list.length > 0 && (
          <button type="button" className="analyze-link" title="At most 50 markets at once" onClick={() => setMore(list.slice(0, 49).join(', '))}>
            Every market of the watchlist ({Math.min(49, list.length)})
          </button>
        )}
      </div>
    </Modal>
  )
}
