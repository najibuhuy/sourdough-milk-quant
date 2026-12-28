import { session } from '../../chart/workspace'
import { useStore } from '../../lib/tinyStore'

export function Toast() {
  const t = useStore(session, (s) => s.toast)
  return t ? <div className={`cw-toast${t.bad ? ' bad' : ''}`} role="status">{t.text}</div> : null
}
