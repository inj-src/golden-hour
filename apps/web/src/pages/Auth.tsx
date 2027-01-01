import { useState, type FormEvent, type ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { signIn, signOut as endSession, signUp } from '../lib/api'
import { bankName, BANK_IDS } from '../lib/format'
import type { Session } from '../lib/types'

function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="auth">
      <main className="auth-form"><div className="brand" style={{ padding: 0 }}><img src="/favicon.svg" alt="" />Golden Hour</div><div>{children}</div></main>
      <aside className="auth-side">
        <h2>Stop stolen money <span>before it becomes cash.</span></h2>
        <svg viewBox="0 0 560 250" aria-hidden fill="none">
          <path d="M0 125C150 125 130 55 280 55S420 55 560 55" stroke="#7a6bff" strokeWidth="44" strokeOpacity=".75" />
          <path d="M0 160C150 160 130 195 280 195S400 170 560 170" stroke="#39c6a3" strokeWidth="26" strokeOpacity=".75" />
          <path d="M280 205C390 205 400 232 560 232" stroke="#f0507a" strokeWidth="8" strokeOpacity=".9" />
          {[0, 280, 556].map((x) => <rect key={x} x={x} y="18" width="4" height="222" rx="2" fill="#fff" fillOpacity=".85" />)}
        </svg>
        <p>One service follows the money across all five banks of Byte City, applies each bank's own rules, and records the reason for every decision.</p>
      </aside>
    </div>
  )
}

function useSubmit(action: (form: Record<string, string>) => Promise<unknown>, onDone: () => Promise<void>) {
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setBusy(true); setError(null)
    try {
      await action(Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>)
      await onDone()
    } catch (problem) { setError((problem as Error).message) } finally { setBusy(false) }
  }
  return { submit, error, busy }
}

function Field({ label, ...input }: { label: string; name: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return <div className="field"><label htmlFor={input.name}>{label}</label><input id={input.name} className="input" required {...input} /></div>
}

export function SignIn({ onDone }: { onDone: () => Promise<void> }) {
  const { submit, error, busy } = useSubmit(signIn, onDone)
  return (
    <AuthLayout>
      <h1>Sign in</h1>
      <p className="muted">For bank fraud officers and service admins.</p>
      <form className="form" onSubmit={submit}>
        <Field label="Email" name="email" type="email" autoComplete="username" />
        <Field label="Password" name="password" type="password" autoComplete="current-password" />
        {error && <p role="alert" style={{ color: 'var(--bad)' }}>{error}</p>}
        <button className="button primary" disabled={busy}>{busy ? 'Signing in' : 'Sign in'}</button>
      </form>
      <p>New to Golden Hour? <Link to="/signup">Sign up your bank</Link></p>
    </AuthLayout>
  )
}

export function SignUp({ onDone }: { onDone: () => Promise<void> }) {
  const { submit, error, busy } = useSubmit(signUp, onDone)
  return (
    <AuthLayout>
      <h1>Sign up your bank</h1>
      <p className="muted">An admin approves each account before it can see any cases.</p>
      <form className="form" onSubmit={submit}>
        <div className="field"><label htmlFor="bankId">Bank</label>
          <select id="bankId" name="bankId" className="input" style={{ width: '100%', minHeight: 36 }} required defaultValue="">
            <option value="" disabled>Choose your bank</option>
            {BANK_IDS.map((id) => <option key={id} value={id}>{bankName(id)}</option>)}
          </select></div>
        <Field label="Your name" name="name" autoComplete="name" />
        <Field label="Work email" name="email" type="email" autoComplete="username" />
        <Field label="Password" name="password" type="password" autoComplete="new-password" minLength={10} placeholder="At least 10 characters" />
        {error && <p role="alert" style={{ color: 'var(--bad)' }}>{error}</p>}
        <button className="button primary" disabled={busy}>{busy ? 'Sending' : 'Request access'}</button>
      </form>
      <p>Already have an account? <Link to="/login">Sign in</Link></p>
    </AuthLayout>
  )
}

export function AccessStatusPage({ user, refresh }: { user: Session; refresh: () => Promise<void> }) {
  const bank = user.bank_id ? bankName(user.bank_id) : 'Your bank'
  const [error, setError] = useState<string | null>(null)
  const signOut = async () => { setError(null); try { await endSession(); await refresh() } catch (problem) { setError((problem as Error).message) } }
  return (
    <AuthLayout>
      <h1>{user.status === 'pending' ? 'Waiting for approval' : 'Portal access is suspended'}</h1>
      <p style={{ margin: '8px 0 24px' }}>{user.status === 'pending'
        ? `An admin needs to approve ${bank}. This page opens your portal as soon as they do.`
        : `An admin has suspended ${bank}'s portal. Your customers' cases are still being handled.`}</p>
      {error && <p role="alert" style={{ color: 'var(--bad)', marginBottom: 12 }}>{error}</p>}
      <button className="button" onClick={() => void signOut()}>Sign out</button>
    </AuthLayout>
  )
}
