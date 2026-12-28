import { useNavigate } from 'react-router-dom'
import { dismissFired, firedStore } from '../lib/fired'
import { useStore } from '../lib/tinyStore'

/** Fired alerts, until they are closed or opened. */
export function AlertToasts() {
  const list = useStore(firedStore, (s) => s.list)
  const navigate = useNavigate()
  if (list.length === 0) return null
  return (
    <div className="fired" role="status">
      {list.map((f) => (
        <div key={f.id}>
          <button type="button" onClick={() => { dismissFired(f.id); navigate(`/chart?id=${encodeURIComponent(f.market)}`) }}>
            <b>{f.market}</b>
            <span>{f.message}</span>
          </button>
          <button type="button" className="pin-x" aria-label="Dismiss" onClick={() => dismissFired(f.id)}>×</button>
        </div>
      ))}
    </div>
  )
}
