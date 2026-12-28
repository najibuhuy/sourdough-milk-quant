import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useEngine, useInfo } from '../../chart/bench'
import { dropOrder, followLedger, ledger, positionOf, sendTicket, tradeName, waitingOf, type Ticket } from '../../chart/ledger'
import { fmtDec } from '../../chart/util'
import { patchSettings, session, toast, workspace } from '../../chart/workspace'
import { useStore } from '../../lib/tinyStore'
import { Drop, errText, IconBtn, NumField, pctClass } from './ui'

const signed = (v: number) => `${v >= 0 ? '+' : ''}${fmtDec(v, 2)}`

/** Orders on the paper account, at the chart's market. Hidden in a replay,
 *  which has an account of its own. */
export function PaperBar() {
  const on = useStore(workspace, (w) => w.settings.paper)
  const replaying = useStore(session, (s) => s.replay !== null || s.picking)
  return on && !replaying ? <Bar /> : null
}

function Bar() {
  const active = useStore(workspace, (w) => w.layout.active)
  const id = useStore(workspace, (w) => w.layout.cells[w.layout.active].id)
  const info = useInfo(id)
  const { pf, orders, error } = useStore(ledger, (s) => s)
  const engine = useEngine(active)
  const [type, setType] = useState<Ticket['type']>('market')
  const [qty, setQty] = useState(1)
  const [price, setPrice] = useState('')
  const [target, setTarget] = useState('')
  const [stop, setStop] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(followLedger, [])
  // prices typed for one market mean nothing in the next
  useEffect(() => {
    setPrice('')
    setTarget('')
    setStop('')
  }, [id])

  const last = engine?.lastPrice() ?? 0
  const held = positionOf(pf, id)
  const waiting = waitingOf(orders, id)
  const gain = held && last > 0 ? (last - held.avg_cost) * held.qty : null
  const send = async (t: Partial<Ticket> & Pick<Ticket, 'side'>) => {
    setBusy(true)
    try {
      toast(await sendTicket(id, info.type, last, { type, qty, price, target, stop, ...t }))
    } catch (e) {
      toast(errText(e), true)
    }
    setBusy(false)
  }
  const cancel = (n: number) => void dropOrder(n).then(() => toast('Order cancelled'), (e) => toast(errText(e), true))
  const off = pf && !pf.enabled
  const known = tradeName(id, info.type)
  return (
    <div className="cw-replay" role="toolbar" aria-label="Paper trading">
      <span className="cw-badge warn" title="Simulated money. Nothing here reaches an exchange or a broker">Paper</span>
      {off ? (
        <span className="cw-dim">The paper account needs the backend’s database: set DATABASE_URL and restart it.</span>
      ) : !known ? (
        <span className="cw-dim">The paper account trades US and Indonesian stocks, commodities and Binance spot; not {id}.</span>
      ) : (
        <>
          <select className="trade-input" aria-label="Order type" value={type} onChange={(e) => setType(e.target.value as Ticket['type'])}>
            <option value="market">Market</option><option value="limit">Limit</option><option value="stop">Stop</option>
          </select>
          {type !== 'market' && <input className="trade-input cw-lvl" inputMode="decimal" placeholder="Price" aria-label="Price" value={price} onChange={(e) => setPrice(e.target.value)} />}
          <label className="cw-check">Size <NumField value={qty} min={0} width={80} onChange={setQty} /></label>
          <input className="trade-input cw-lvl" placeholder="Stop: 95 or 2%" aria-label="Stop loss" title="Sells what this buy opens when the price falls here" value={stop} onChange={(e) => setStop(e.target.value)} />
          <input className="trade-input cw-lvl" placeholder="Target or 4%" aria-label="Take profit" title="Sells what this buy opens when the price rises here" value={target} onChange={(e) => setTarget(e.target.value)} />
          <button type="button" className="run-btn buy" disabled={busy} onClick={() => void send({ side: 'buy' })}>Buy</button>
          <button type="button" className="run-btn sell" disabled={busy || !held} title={held ? undefined : 'The account sells only what it holds'} onClick={() => void send({ side: 'sell' })}>Sell</button>
          {held && (
            <>
              <i className="cw-sep" />
              <span className="num">Holds {held.qty} at {fmtDec(held.avg_cost, info.decimals)}</span>
              {gain !== null && <b className={`num ${pctClass(gain)}`}>{signed(gain)}</b>}
              <button type="button" className="run-btn ghost" disabled={busy} onClick={() => void send({ side: 'sell', type: 'market', qty: held.qty })}>Close</button>
            </>
          )}
          {waiting.length > 0 && (
            <Drop title="Waiting orders" label={<>{waiting.length} waiting ⌄</>}>
              {() => (
                <div className="cw-pos">
                  {waiting.map((o) => (
                    <div key={o.id}>
                      <span>{o.side === 'buy' ? 'Buy' : 'Sell'} {o.qty} at {fmtDec(o.price, info.decimals)}</span>
                      <span className="cw-dim">{o.reason ?? o.type}</span>
                      <button type="button" className="run-btn ghost" onClick={() => cancel(o.id)}>Cancel</button>
                    </div>
                  ))}
                </div>
              )}
            </Drop>
          )}
        </>
      )}
      <span className="cw-grow" />
      {error && <span className="cw-err" title={error}>the account does not answer</span>}
      {pf?.enabled && <span className="num cw-dim">Cash {fmtDec(pf.cash, 2)}</span>}
      <Link className="analyze-link" to="/trade">Account</Link>
      <IconBtn icon="x" size={14} label="Close paper trading" onClick={() => patchSettings({ paper: false })} />
    </div>
  )
}
