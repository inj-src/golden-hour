import { createRootRouteWithContext, createRoute, createRouter, Outlet, redirect } from '@tanstack/react-router'
import { homeFor, type RouterContext } from './lib/session'
import { ActivityPage, Banks, Failures, Logs } from './pages/Admin'
import { AccessStatusPage, SignIn, SignUp } from './pages/Auth'
import { Corrections, Documents, Freezes, Notices } from './pages/Bank'
import { CasePage } from './pages/CasePage'
import { Cases } from './pages/Cases'
import { Costs } from './pages/Costs'
import { Messages } from './pages/Messages'
import { OverviewPage } from './pages/Overview'
import { PageError } from './ui'
import { Shell, useRun } from './ui/Shell'

/** Only a page of this site, never another one. */
const safeRedirect = (value: unknown) => (typeof value === 'string' && /^\/(?![/\\])/.test(value) ? value : undefined)

const root = createRootRouteWithContext<RouterContext>()({ component: () => <Outlet /> })

const login = createRoute({
  getParentRoute: () => root, path: 'login',
  validateSearch: (search: Record<string, unknown>): { redirect?: string } => { const next = safeRedirect(search.redirect); return next ? { redirect: next } : {} },
  beforeLoad: ({ context, search }) => {
    if (!context.user) return
    const next = safeRedirect(search.redirect)
    if (next) throw redirect({ href: next, replace: true })
    throw redirect({ to: homeFor(context.user), replace: true })
  },
  component: function LoginRoute() { return <SignIn onDone={login.useRouteContext().refresh} /> },
})
const signup = createRoute({
  getParentRoute: () => root, path: 'signup',
  beforeLoad: ({ context }) => { if (context.user) throw redirect({ to: homeFor(context.user), replace: true }) },
  component: function SignUpRoute() { return <SignUp onDone={signup.useRouteContext().refresh} /> },
})

const portal = createRoute({
  getParentRoute: () => root, id: '_portal',
  beforeLoad: ({ context, location }) => {
    if (!context.user) throw redirect({ to: '/login', search: { redirect: location.href }, replace: true })
    return { user: context.user }
  },
  component: function Portal() {
    const { user, refresh } = portal.useRouteContext()
    if (user.role === 'officer' && user.status !== 'approved') return <AccessStatusPage user={user} refresh={refresh} />
    return <Shell user={user} refresh={refresh}><Outlet /></Shell>
  },
})
const useUser = () => portal.useRouteContext().user

/** Sends a person away from the other panel's pages. The server refuses their data too. */
const only = (role: 'admin' | 'officer') => ({ context }: { context: { user: NonNullable<RouterContext['user']> } }) => {
  if (context.user.role !== role) throw redirect({ to: homeFor(context.user), replace: true })
}
const admin = createRoute({ getParentRoute: () => portal, id: '_admin', beforeLoad: only('admin'), component: () => <Outlet /> })
const officer = createRoute({ getParentRoute: () => portal, id: '_officer', beforeLoad: only('officer'), component: () => <Outlet /> })

const cases = createRoute({
  getParentRoute: () => portal, path: 'cases',
  validateSearch: (search: Record<string, unknown>): { q?: string } => (typeof search.q === 'string' && search.q.trim() ? { q: search.q } : {}),
  component: function CasesRoute() { return <Cases user={useUser()} run={useRun()} /> },
})
const onePage = createRoute({ getParentRoute: () => portal, path: 'cases/$id', component: function CaseRoute() { return <CasePage user={useUser()} /> } })
const freezes = createRoute({ getParentRoute: () => portal, path: 'freezes', component: function FreezesRoute() { return <Freezes user={useUser()} run={useRun()} /> } })
const messages = createRoute({ getParentRoute: () => portal, path: 'messages', component: function MessagesRoute() { return <Messages user={useUser()} run={useRun()} /> } })

const overview = createRoute({ getParentRoute: () => admin, path: 'overview', component: function OverviewRoute() { return <OverviewPage run={useRun()} /> } })
const activity = createRoute({ getParentRoute: () => admin, path: 'activity', component: function ActivityRoute() { return <ActivityPage run={useRun()} /> } })
const failures = createRoute({ getParentRoute: () => admin, path: 'failures', component: function FailuresRoute() { return <Failures run={useRun()} /> } })
const costs = createRoute({ getParentRoute: () => admin, path: 'costs', component: function CostsRoute() { return <Costs run={useRun()} /> } })
const banks = createRoute({ getParentRoute: () => admin, path: 'banks', component: Banks })
const logs = createRoute({ getParentRoute: () => admin, path: 'logs', component: Logs })

const notices = createRoute({ getParentRoute: () => officer, path: 'notices', component: Notices })
const documents = createRoute({ getParentRoute: () => officer, path: 'documents', component: Documents })
const corrections = createRoute({ getParentRoute: () => officer, path: 'corrections', component: Corrections })

const goHome = ({ context }: { context: RouterContext }) => {
  if (!context.user) throw redirect({ to: '/login', replace: true })
  throw redirect({ to: homeFor(context.user), replace: true })
}
const index = createRoute({ getParentRoute: () => root, path: '/', beforeLoad: goHome })
const unknown = createRoute({ getParentRoute: () => root, path: '$', beforeLoad: goHome })

export const router = createRouter({
  routeTree: root.addChildren([
    index, unknown, login, signup,
    portal.addChildren([
      cases, onePage, freezes, messages,
      admin.addChildren([overview, activity, failures, costs, banks, logs]), officer.addChildren([notices, documents, corrections]),
    ]),
  ]),
  context: { user: null, refresh: async () => {} },
  defaultErrorComponent: PageError,
})

declare module '@tanstack/react-router' {
  interface Register { router: typeof router }
}
