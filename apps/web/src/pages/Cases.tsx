import { useState } from 'react'
import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { bankName, CASE_STATUS, OUTCOMES, plural, statusOf, taka, usd, when } from '../lib/format'
import type { CaseSummary, Session } from '../lib/types'
import { useCases } from '../lib/useCases'
import { Badge, CaseName, Empty, Loaded, PageHead, Tabs, StatusBadge } from '../ui'

type Filter = 'attention' | 'open' | 'closed' | 'all'

const needsAttention = (item: CaseSummary) => item.urgent_reason !== null || item.unsure_count > 0
const FILTERS: Record<Filter, { label: string; test: (item: CaseSummary) => boolean }> = {
  all: { label: 'All', test: () => true },
  attention: { label: 'Urgent or unsure', test: needsAttention },
  open: { label: 'Open', test: (item) => item.status !== 'closed' },
  closed: { label: 'Closed', test: (item) => item.status === 'closed' },
}

const matches = (item: CaseSummary, text: string) =>
  `${item.name} ${item.run} ${item.title} ${item.banks.map((id) => `${id} ${bankName(id)}`).join(' ')}`.toLowerCase().includes(text.toLowerCase())

/** Urgent first, then unsure, then the latest activity. */
const byPriority = (a: CaseSummary, b: CaseSummary) =>
  Number(b.urgent_reason !== null) - Number(a.urgent_reason !== null)
  || Number(b.unsure_count > 0) - Number(a.unsure_count > 0)
  || (b.updated_at ?? '').localeCompare(a.updated_at ?? '')

export function CaseBadge({ item }: { item: CaseSummary }) {
  return <StatusBadge status={item.outcome ? statusOf(OUTCOMES, item.outcome) : statusOf(CASE_STATUS, item.status)} />
}

export function Cases({ user, run }: { user: Session; run: string }) {
  const [filter, setFilter] = useState<Filter>('all')
  const { q: search = '' } = useSearch({ from: '/_portal/cases' })
  const navigate = useNavigate({ from: '/cases' })
  const live = useCases(run)
  return (
    <>
      <PageHead title="Cases">{user.bank_id ? `Cases that involve ${bankName(user.bank_id)} accounts or customers.` : 'Every case across the five banks.'}</PageHead>
      <Loaded live={live}>{(all) => {
        const found = all.filter((item) => matches(item, search))
        const shown = found.filter(FILTERS[filter].test).sort(byPriority)
        return (
          <>
            <Tabs value={filter} onChange={setFilter} options={(Object.keys(FILTERS) as Filter[]).map((value) => ({ value, label: FILTERS[value].label, count: found.filter(FILTERS[value].test).length }))} />
            {search && <p style={{ padding: '12px 0' }}>Results for “{search}”. <button className="link" onClick={() => void navigate({ search: {} })}>Clear search</button></p>}
            {shown.length ? <CaseTable cases={shown} /> : all.length
              ? <Empty title="No matching cases">Try another tab or clear the search.</Empty>
              : <Empty title="No cases yet">Cases appear here as soon as a customer reports a theft.</Empty>}
          </>
        )
      }}</Loaded>
    </>
  )
}

export function CaseTable({ cases }: { cases: CaseSummary[] }) {
  const navigate = useNavigate()
  return (
    <div className="table-wrap"><table>
      <thead><tr><th>Stolen</th><th>Status</th><th>Case</th><th>Banks</th><th className="right">Frozen</th><th className="right">LLM cost</th><th className="right">Updated</th></tr></thead>
      <tbody>{cases.map((item) => (
        <tr key={item.id} className="clickable" onClick={() => void navigate({ to: '/cases/$id', params: { id: item.id } })}>
          <td className="amount-cell">{item.amount_stolen ? taka(item.amount_stolen) : 'None'}</td>
          <td><CaseBadge item={item} /></td>
          <td>
            <Link to="/cases/$id" params={{ id: item.id }} className="strong" onClick={(event) => event.stopPropagation()}>{item.title}</Link> <CaseName name={item.name} run={item.run} />
            {item.urgent_reason && <span className="sub"><Badge tone="bad">Urgent</Badge> {item.urgent_reason}</span>}
            {!item.urgent_reason && item.unsure_count > 0 && <span className="sub"><Badge tone="warn">Unsure</Badge> {plural(item.unsure_count, 'open question')}</span>}
          </td>
          <td className="nowrap">{item.banks.join(', ')}</td>
          <td className="right num">{taka(item.amount_frozen)}</td>
          <td className="right num">{usd(item.llm_cost_usd)}</td>
          <td className="right num nowrap">{when(item.updated_at)}</td>
        </tr>
      ))}</tbody>
    </table></div>
  )
}
