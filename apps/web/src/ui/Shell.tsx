import { createContext, useContext, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useLocation, useNavigate } from '@tanstack/react-router'
import { Activity, Building2, FileText, Gauge, Inbox, Lock, LogOut, Megaphone, MessageSquare, PanelLeftClose, PanelLeftOpen, PencilLine, ScrollText, Search, TriangleAlert, Wallet } from 'lucide-react'
import { ApiError, signOut as endSession } from '../lib/api'
import { bankName, clock } from '../lib/format'
import type { Run, Session } from '../lib/types'
import { useLive } from '../lib/useLive'

const RunContext = createContext('')
export const useRun = () => useContext(RunContext)

const NAV = {
  officer: [
    { to: '/cases', label: 'Cases', icon: Inbox }, { to: '/freezes', label: 'Freezes', icon: Lock },
    { to: '/messages', label: 'Messages', icon: MessageSquare }, { to: '/notices', label: 'Notices', icon: Megaphone },
    { to: '/documents', label: 'Documents', icon: FileText }, { to: '/corrections', label: 'Corrections', icon: PencilLine },
  ],
  admin: [
    { to: '/overview', label: 'Overview', icon: Gauge }, { to: '/activity', label: 'Activity', icon: Activity },
    { to: '/cases', label: 'Cases', icon: Inbox }, { to: '/freezes', label: 'Freezes', icon: Lock }, { to: '/messages', label: 'Messages', icon: MessageSquare },
    { to: '/banks', label: 'Banks', icon: Building2 }, { to: '/failures', label: 'Failures', icon: TriangleAlert },
    { to: '/costs', label: 'LLM cost', icon: Wallet }, { to: '/logs', label: 'Logs', icon: ScrollText },
  ],
} as const

/** Pages whose contents depend on the chosen run. */
const RUN_PAGES = ['/overview', '/activity', '/cases', '/freezes', '/messages', '/failures', '/costs']
const SIDEBAR_KEY = 'golden-hour-sidebar-collapsed'

export function Shell({ user, refresh, children }: { user: Session; refresh: () => Promise<void>; children: ReactNode }) {
  const [run, setRun] = useState('')
  const [search, setSearch] = useState('')
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem(SIDEBAR_KEY) === '1' } catch { return false }
  })
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const [signOutFailed, setSignOutFailed] = useState(false)
  const runs = useLive<Run[]>('/runs')
  const active = (runs.data ?? []).filter((item) => item.status === 'active').length

  const toggleSidebar = () => {
    setCollapsed((prev) => {
      const next = !prev
      try { localStorage.setItem(SIDEBAR_KEY, next ? '1' : '0') } catch { /* ignore */ }
      return next
    })
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const q = search.trim()
    void navigate({ to: '/cases', search: q ? { q } : {} })
  }
  const signOut = async () => {
    setSignOutFailed(false)
    try { await endSession() } catch (error) {
      // 401 means the session had already ended.
      if (!(error instanceof ApiError && error.status === 401)) { setSignOutFailed(true); return }
    }
    await refresh()
    await navigate({ to: '/login', search: {}, replace: true })
  }

  return (
    <div className={`shell${collapsed ? ' collapsed' : ''}`}>
      <aside className="sidebar">
        <div className="brand" title={collapsed ? 'Golden Hour' : undefined}>
          <img src="/favicon.svg" alt="" />
          <div className="brand-text">Golden Hour<small>{user.bank_id ? bankName(user.bank_id) : 'Service admin'}</small></div>
        </div>
        <nav className="nav" aria-label="Main">
          {NAV[user.role].map((item) => (
            <Link key={item.to} to={item.to} activeProps={{ className: 'active' }} title={collapsed ? item.label : undefined}>
              <item.icon size={16} aria-hidden />
              <span className="nav-label">{item.label}</span>
            </Link>
          ))}
        </nav>
        <div className="account">
          <div className="account-info"><div className="strong">{user.name}</div><div className="muted">{user.email}</div></div>
          {collapsed
            ? <button className="icon-btn" title={signOutFailed ? 'Sign-out failed. Try again' : 'Sign out'} aria-label={signOutFailed ? 'Sign-out failed. Try again' : 'Sign out'} onClick={() => void signOut()}><LogOut size={16} aria-hidden /></button>
            : <button className="link" onClick={() => void signOut()}>{signOutFailed ? 'Sign-out failed. Try again' : 'Sign out'}</button>}
        </div>
      </aside>
      <div>
        <div className="topbar">
          <button
            type="button"
            className="icon-btn sidebar-toggle"
            aria-expanded={!collapsed}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            onClick={toggleSidebar}
          >
            {collapsed ? <PanelLeftOpen size={17} aria-hidden /> : <PanelLeftClose size={17} aria-hidden />}
          </button>
          <form className="search" role="search" onSubmit={submit}>
            <Search size={15} aria-hidden />
            <input aria-label="Search cases" placeholder="Search cases" value={search} onChange={(event) => setSearch(event.target.value)} />
          </form>
          <div className="end">
            {runs.data && <span className={`live ${active ? 'on' : ''}`}>{active ? `${active} active ${active === 1 ? 'run' : 'runs'}` : 'No active run'}</span>}
            {RUN_PAGES.includes(pathname.replace(/\/$/, '')) && <select className="input" aria-label="Run" value={run} onChange={(event) => setRun(event.target.value)}>
              <option value="">All runs</option>
              {(runs.data ?? []).map((item) => <option key={item.id} value={item.id}>{item.label}, {clock(item.started_at)}</option>)}
            </select>}
          </div>
        </div>
        <main className="page">
          <RunContext.Provider value={run}>{children}</RunContext.Provider>
        </main>
      </div>
    </div>
  )
}
