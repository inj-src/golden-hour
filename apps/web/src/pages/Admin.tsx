import { useEffect, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { api, query } from '../lib/api'
import { bankName, BANK_IDS, clock, day, statusOf, when, type Tone } from '../lib/format'
import type { AccessStatus, Activity, BankAccount, BankId, Failure, LogLine } from '../lib/types'
import { useLive } from '../lib/useLive'
import { Badge, Banner, ConfirmButton, Empty, Loaded, PageHead, ResultBadge, Tabs } from '../ui'

const ACCESS: Record<AccessStatus, { label: string; tone: Tone }> = {
  pending: { label: 'Waiting', tone: 'warn' }, approved: { label: 'Approved', tone: 'good' }, suspended: { label: 'Suspended', tone: 'bad' },
}
export const FAILURE: Record<Failure['state'], { label: string; tone: Tone }> = {
  recovered: { label: 'Recovered', tone: 'good' }, retrying: { label: 'Retrying', tone: 'info' }, unresolved: { label: 'Unresolved', tone: 'bad' },
}

export function ActivityPage({ run }: { run: string }) {
  const live = useLive<Activity[]>(`/admin/activity${query({ run })}`)
  const [bank, setBank] = useState<BankId | 'all'>('all')
  return (
    <>
      <PageHead title="Activity">Every step the service takes, across all banks. Newest first.</PageHead>
      <Tabs value={bank} onChange={setBank} options={[{ value: 'all', label: 'All banks' }, ...BANK_IDS.map((id) => ({ value: id, label: bankName(id) }))]} />
      <Loaded live={live}>{(items) => <ActivityTable items={bank === 'all' ? items : items.filter((item) => item.bank_id === bank)} />}</Loaded>
    </>
  )
}

export function ActivityTable({ items }: { items: Activity[] }) {
  if (!items.length) return <Empty title="No activity yet">Steps appear here as the service works.</Empty>
  return (
    <div className="table-wrap"><table>
      <thead><tr><th>Time</th><th>What happened</th><th>Result</th><th>Bank</th><th>Case</th></tr></thead>
      <tbody>{items.map((item) => <tr key={item.id}>
        <td className="num nowrap">{when(item.at)}</td>
        <td className="strong">{item.title}</td>
        <td className="nowrap"><ResultBadge result={item.result} /></td>
        <td className="nowrap">{item.bank_id ? bankName(item.bank_id) : 'Service'}</td>
        <td>{item.case_id ? <Link to="/cases/$id" params={{ id: item.case_id }}><code>{item.case_name}</code></Link> : 'None'}</td>
      </tr>)}</tbody>
    </table></div>
  )
}

export function Banks() {
  const live = useLive<BankAccount[]>('/admin/banks')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const setStatus = async (account: BankAccount, status: 'APPROVED' | 'SUSPENDED' | 'DECLINED') => {
    setBusy(account.id); setError(null)
    try { await api.post(`/admin/banks/${account.id}`, { status }); await live.refresh() }
    catch (problem) { setError((problem as Error).message) } finally { setBusy(null) }
  }
  return (
    <>
      <PageHead title="Banks">Approve or suspend portal access. Suspending a bank closes its portal only, and its cases are still handled.</PageHead>
      {error && <Banner tone="bad">{error}</Banner>}
      <Loaded live={live}>{(accounts) => (
        <div className="table-wrap"><table>
          <thead><tr><th>Bank</th><th>Status</th><th>Officer</th><th>Signed up</th><th><span className="sr">Action</span></th></tr></thead>
          <tbody>{accounts.map((account) => <tr key={account.id}>
            <td className="strong">{bankName(account.bank_id)}</td>
            <td><Badge tone={statusOf(ACCESS, account.status).tone}>{statusOf(ACCESS, account.status).label}</Badge></td>
            <td>{account.officer}<span className="sub">{account.email}</span></td>
            <td>{day(account.signed_up_at)}</td>
            <td className="right">{account.status === 'approved'
              ? <ConfirmButton label="Suspend" confirm="Suspend now" onConfirm={() => setStatus(account, 'SUSPENDED')} />
              : <span className="row end">
                <button className="button primary" disabled={busy === account.id} onClick={() => void setStatus(account, 'APPROVED')}>{account.status === 'pending' ? 'Approve' : 'Restore'}</button>
                {account.status === 'pending' && <ConfirmButton label="Decline" confirm="Decline now" onConfirm={() => setStatus(account, 'DECLINED')} />}
              </span>}</td>
          </tr>)}
          {BANK_IDS.filter((id) => !accounts.some((account) => account.bank_id === id)).map((id) => <tr key={id}>
            <td className="strong">{bankName(id)}</td><td><Badge>Not signed up</Badge></td><td className="muted">No officer yet</td><td /><td />
          </tr>)}</tbody>
        </table></div>)}</Loaded>
    </>
  )
}

export function Failures({ run }: { run: string }) {
  const live = useLive<Failure[]>(`/admin/failures${query({ run })}`)
  return (
    <>
      <PageHead title="Failures">What went wrong, and what the service did about it.</PageHead>
      <Loaded live={live}>{(items) => items.length === 0 ? <Empty title="No failures">Refused requests, retries and failed LLM calls appear here.</Empty> : (
        <div className="table-wrap"><table>
          <thead><tr><th>Time</th><th>Status</th><th>What happened</th><th>Bank</th><th>Case</th></tr></thead>
          <tbody>{items.map((item) => <tr key={item.id}>
            <td className="num nowrap">{when(item.at)}</td>
            <td><Badge tone={statusOf(FAILURE, item.state).tone}>{statusOf(FAILURE, item.state).label}</Badge></td>
            <td><span className="strong">{item.what}</span><span className="sub">{item.handling}</span></td>
            <td className="nowrap">{item.bank_id ? bankName(item.bank_id) : 'Service'}</td>
            <td>{item.case_id ? <Link to="/cases/$id" params={{ id: item.case_id }}><code>{item.case_name}</code></Link> : 'None'}</td>
          </tr>)}</tbody>
        </table></div>)}</Loaded>
    </>
  )
}

export function Logs() {
  const [text, setText] = useState('')
  const [search, setSearch] = useState('')
  useEffect(() => { const timer = window.setTimeout(() => setSearch(text.trim()), 250); return () => window.clearTimeout(timer) }, [text])
  const live = useLive<LogLine[]>(`/admin/logs${query({ q: search })}`)
  return (
    <>
      <PageHead title="Logs">The newest 5,000 lines since the last restart. Phone numbers are removed before a line is written.</PageHead>
      <input className="input" style={{ maxWidth: 420 }} type="search" aria-label="Search logs" placeholder="Search logs, such as a phone number" value={text} onChange={(event) => setText(event.target.value)} />
      <Loaded live={live}>{(lines) => lines.length === 0
        ? <Empty title="No matching lines">{search ? `Nothing in the logs contains “${search}”.` : 'Nothing has been written since the last restart.'}</Empty>
        : <div className="table-wrap" style={{ marginTop: 12 }}><table className="log"><tbody>{lines.map((line) => <tr key={line.id}>
          <td className="muted nowrap">{clock(line.at)}</td><td style={{ color: line.level === 'error' ? 'var(--bad)' : line.level === 'warn' ? 'var(--warn)' : 'var(--muted)' }}>{line.level}</td><td>{line.text}</td>
        </tr>)}</tbody></table></div>}</Loaded>
    </>
  )
}
