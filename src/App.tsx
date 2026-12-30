import { lazy, Suspense } from 'react'
import { NavLink, Route, Routes, useLocation } from 'react-router-dom'
import { MarketProvider, useMarket } from './state/store'
import { Home } from './pages/Home'
import { Statistics } from './pages/Statistics'
import { Learning } from './pages/Learning'
import { Trade } from './pages/Trade'
import { AlertToasts } from './components/AlertToasts'

// the chart's engine and Pine are loaded when a page that needs them opens
const Chart = lazy(() => import('./pages/Chart').then((m) => ({ default: m.Chart })))
const Screener = lazy(() => import('./pages/Screener').then((m) => ({ default: m.Screener })))
const Heatmap = lazy(() => import('./pages/Heatmap').then((m) => ({ default: m.Heatmap })))
const Options = lazy(() => import('./pages/Options').then((m) => ({ default: m.Options })))
const Lab = lazy(() => import('./pages/Lab').then((m) => ({ default: m.Lab })))

function ConnStatus() {
  const { connected } = useMarket()
  return (
    <div className="conn-pill">
      <span className={`conn-dot ${connected ? 'live' : ''}`} />
      <span className="nav-text">{connected ? 'live feed connected' : 'reconnecting…'}</span>
    </div>
  )
}

const MENUS = [
  { to: '/', label: 'Home', icon: '⌂' },
  { to: '/chart', label: 'Chart', icon: '◫' },
  { to: '/screener', label: 'Screener', icon: '≡' },
  { to: '/heatmap', label: 'Heatmap', icon: '▦' },
  { to: '/options', label: 'Options', icon: 'Γ' },
  { to: '/lab', label: 'Quant Lab', icon: '⚗' },
  { to: '/statistics', label: 'Statistics', icon: '∿' },
  { to: '/learning', label: 'Learning', icon: '✎' },
  { to: '/trade', label: 'Trade', icon: '⇅' },
]

export default function App() {
  // the chart takes the whole window; the menu shrinks to its icons beside it
  const full = useLocation().pathname === '/chart'
  return (
    <MarketProvider>
      <div className={full ? 'app full' : 'app'}>
        <nav className="sidebar">
          <div className="brand">
            quant<span>·</span>board
          </div>
          {MENUS.map((m) => (
            <NavLink
              key={m.to}
              to={m.to}
              title={m.label}
              end={m.to === '/'}
              className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}
            >
              <span className="icon">{m.icon}</span>
              <span className="nav-text">{m.label}</span>
            </NavLink>
          ))}
          <div className="sidebar-footer">
            <ConnStatus />
          </div>
        </nav>
        <main className="main">
          <Suspense fallback={<div className="empty">Loading…</div>}>
            <Routes>
              <Route path="/" element={<Home />} />
              <Route path="/chart" element={<Chart />} />
              <Route path="/screener" element={<Screener />} />
              <Route path="/heatmap" element={<Heatmap />} />
              <Route path="/options" element={<Options />} />
              <Route path="/lab" element={<Lab />} />
              <Route path="/statistics" element={<Statistics />} />
              <Route path="/learning" element={<Learning />} />
              <Route path="/trade" element={<Trade />} />
            </Routes>
          </Suspense>
        </main>
        <AlertToasts />
      </div>
    </MarketProvider>
  )
}
