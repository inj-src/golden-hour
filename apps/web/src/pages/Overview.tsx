import { Fragment, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { ChevronDown } from 'lucide-react'
import { query } from '../lib/api'
import { bankName, clock, plural, statusOf, taka, usd } from '../lib/format'
import type { Activity, BankId, Failure, Overview } from '../lib/types'
import { useCases } from '../lib/useCases'
import { useLive } from '../lib/useLive'
import { Badge, CaseName, Empty, Loaded, PageHead, Section } from '../ui'
import { ActivityTable, FAILURE } from './Admin'
import { CaseBadge, CaseTable } from './Cases'

type OverviewSection = 'funnel' | 'cases' | 'activity' | 'banks'
const ALL_SECTIONS: OverviewSection[] = ['funnel', 'cases', 'activity', 'banks']

export function OverviewPage({ run }: { run: string }) {
  const overview = useLive<Overview>(`/admin/overview${query({ run })}`)
  const cases = useCases(run)
  const activity = useLive<Activity[]>(`/admin/activity${query({ run })}`)
  const failures = useLive<Failure[]>(`/admin/failures${query({ run })}`)
  const [openSections, setOpenSections] = useState<ReadonlySet<OverviewSection>>(() => new Set(ALL_SECTIONS))
  const [showAllCases, setShowAllCases] = useState(false)
  const [openBank, setOpenBank] = useState<BankId | null>(null)

  const allOpen = openSections.size === ALL_SECTIONS.length
  const toggleSection = (key: OverviewSection) => setOpenSections((prev) => {
    const next = new Set(prev)
    if (!next.delete(key)) next.add(key)
    return next
  })
  const toggleAllSections = () => setOpenSections(new Set(allOpen ? [] : ALL_SECTIONS))

  return (
    <>
      <PageHead
        title="Overview"
        action={
          <button type="button" className="button" onClick={toggleAllSections}>
            {allOpen ? 'Collapse all' : 'Expand all'}
          </button>
        }
      >
        What the service is doing across the five banks.
      </PageHead>
      <Loaded live={overview}>{(data) => {
        const frozenShare = data.amount_stolen > 0 ? Math.round((data.amount_frozen / data.amount_stolen) * 100) : 0
        const connectedCount = data.banks.filter((bank) => bank.connected).length
        const allCases = cases.data ?? []
        const allFailures = failures.data ?? []

        return (
          <>
            <dl className="figures">
              <div>
                <dt>Open cases</dt>
                <dd>{data.cases_open} of {data.cases_total}</dd>
                <span className="figure-sub num">{Math.max(0, data.cases_total - data.cases_open)} closed</span>
              </div>
              <div>
                <dt>Money frozen</dt>
                <dd>{taka(data.amount_frozen)}</dd>
                <span className="figure-sub num">
                  {data.amount_stolen > 0 ? `${frozenShare}% of ${taka(data.amount_stolen)}` : 'No thefts reported'}
                  {data.amount_held > 0 ? ` · ${taka(data.amount_held)} held` : ''}
                </span>
              </div>
              <div>
                <dt>Unresolved failures</dt>
                <dd>{data.failures_unresolved}</dd>
                <span className="figure-sub">
                  <Link to="/failures">{data.failures_unresolved ? 'Inspect failures' : 'View failure log'}</Link>
                </span>
              </div>
              <div>
                <dt>LLM cost</dt>
                <dd>{usd(data.llm_cost_usd)}</dd>
                <span className="figure-sub num">
                  {plural(data.llm_calls, 'call')}.{' '}
                  <Link to="/costs">Breakdown</Link>
                </span>
              </div>
            </dl>

            <Section
              title="Where the stolen money is now"
              open={openSections.has('funnel')}
              onToggle={() => toggleSection('funnel')}
              summary={`${taka(data.amount_frozen)} frozen · ${taka(data.amount_held)} held · ${taka(data.amount_cashed_out)} cashed out`}
            >
              <MoneyNow data={data} />
            </Section>

            <Section
              title="Latest cases"
              open={openSections.has('cases')}
              onToggle={() => toggleSection('cases')}
              summary={plural(data.cases_total, 'case')}
              action={<Link to="/cases">See all cases</Link>}
            >
              <Loaded live={cases}>{(items) => {
                if (!items.length) return <Empty title="No cases yet">Cases appear here when a run starts.</Empty>
                const sorted = [...items].sort((a, b) => (b.updated_at ?? '').localeCompare(a.updated_at ?? ''))
                const visible = showAllCases ? sorted : sorted.slice(0, 5)
                return (
                  <>
                    <CaseTable cases={visible} />
                    {sorted.length > 5 && (
                      <div style={{ marginTop: 12 }}>
                        <button type="button" className="link" onClick={() => setShowAllCases((prev) => !prev)}>
                          {showAllCases ? 'Show latest 5 cases' : `Show all ${sorted.length} cases`}
                        </button>
                      </div>
                    )}
                  </>
                )
              }}</Loaded>
            </Section>

            <Section
              title="Latest activity"
              open={openSections.has('activity')}
              onToggle={() => toggleSection('activity')}
              summary={activity.data ? plural(activity.data.length, 'step') : undefined}
              action={<Link to="/activity">See all activity</Link>}
            >
              <Loaded live={activity}>{(items) => <ActivityTable items={items.slice(0, 6)} />}</Loaded>
            </Section>

            <Section
              title="Banks"
              open={openSections.has('banks')}
              onToggle={() => toggleSection('banks')}
              summary={`${connectedCount} of ${data.banks.length} connected`}
              action={<Link to="/banks">Manage access</Link>}
            >
              <div className="table-wrap"><table>
                <thead><tr><th style={{ width: 28 }}><span className="sr">Details</span></th><th>Bank</th><th>Connection</th><th className="right">Cases</th><th className="right">Frozen</th><th className="right">Failures</th></tr></thead>
                <tbody>{data.banks.map((bank) => {
                  const bankCases = allCases.filter((item) => item.banks.includes(bank.bank_id))
                  const bankFailures = allFailures.filter((item) => item.bank_id === bank.bank_id)
                  const expandable = bankCases.length > 0 || bankFailures.length > 0
                  const expanded = expandable && openBank === bank.bank_id
                  return (
                    <Fragment key={bank.bank_id}>
                      <tr
                        className={expandable ? `clickable${expanded ? ' is-open' : ''}` : undefined}
                        onClick={expandable ? () => setOpenBank(expanded ? null : bank.bank_id) : undefined}
                      >
                        <td>
                          {expandable && (
                            <button
                              type="button"
                              className="row-toggle"
                              aria-expanded={expanded}
                              aria-label={`Show ${bankName(bank.bank_id)} details`}
                              onClick={(event) => {
                                event.stopPropagation()
                                setOpenBank(expanded ? null : bank.bank_id)
                              }}
                            >
                              <ChevronDown size={15} className="chevron" aria-hidden />
                            </button>
                          )}
                        </td>
                        <td className="strong">{bankName(bank.bank_id)} <code className="muted">{bank.bank_id}</code></td>
                        <td>{bank.connected ? <Badge tone="good">Connected</Badge> : <Badge>Basic facts only</Badge>}</td>
                        <td className="right num">{bank.cases}</td>
                        <td className="right num">{taka(bank.amount_frozen)}</td>
                        <td className="right num">{bank.failures}</td>
                      </tr>
                      {expanded && (
                        <tr className="receipt-row">
                          <td colSpan={6}>
                            <div className="receipt">
                              <div className="receipt-head">
                                <div>
                                  <span className="strong">{bankName(bank.bank_id)} activity</span>{' '}
                                  <span className="muted">
                                    · {plural(bankCases.length, 'case')} · {plural(bankFailures.length, 'failure')}
                                  </span>
                                </div>
                                <Link to="/cases" search={{ q: bank.bank_id }}>Filter cases by {bank.bank_id}</Link>
                              </div>
                              {bankCases.length > 0 && (
                                <table className="receipt-table">
                                  <thead>
                                    <tr>
                                      <th>Case</th>
                                      <th>Status</th>
                                      <th className="right">Stolen</th>
                                      <th className="right">Frozen</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {bankCases.map((item) => (
                                      <tr key={item.id}>
                                        <td>
                                          <Link to="/cases/$id" params={{ id: item.id }} className="strong">{item.title}</Link>{' '}
                                          <CaseName name={item.name} run={item.run} />
                                        </td>
                                        <td><CaseBadge item={item} /></td>
                                        <td className="right num">{item.amount_stolen ? taka(item.amount_stolen) : 'None'}</td>
                                        <td className="right amount-cell">{taka(item.amount_frozen)}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              )}
                              {bankFailures.length > 0 && (
                                <div className="bank-failures">
                                  {bankFailures.map((failure) => {
                                    const view = statusOf(FAILURE, failure.state)
                                    return (
                                      <div key={failure.id} className="bank-failure-row">
                                        <Badge tone={view.tone}>{view.label}</Badge>
                                        <span className="strong">{failure.what}</span>
                                        <span className="muted">{failure.handling}</span>
                                        <span className="muted num" style={{ marginLeft: 'auto' }}>{clock(failure.at)}</span>
                                      </div>
                                    )
                                  })}
                                </div>
                              )}
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  )
                })}</tbody>
              </table></div>
            </Section>
          </>
        )
      }}</Loaded>
    </>
  )
}

/** One bar for all reported money, then the three answers people ask for, in the same order and colours. */
function MoneyNow({ data }: { data: Overview }) {
  if (!data.amount_stolen) return <p className="muted">No stolen money reported.</p>
  const { amount_frozen: frozen, amount_held: held, amount_cashed_out: lost } = data
  const atRisk = Math.max(0, data.amount_stolen - frozen - held - lost)
  const bar = [{ look: 'stopped', amount: frozen }, { look: 'held', amount: held }, { look: 'risk', amount: atRisk }, { look: 'lost', amount: lost }].filter((part) => part.amount > 0)
  return (
    <div className="money-now">
      <p className="headline"><strong>{taka(frozen + held)}</strong> of {taka(data.amount_stolen)} stopped</p>
      <div className="money-bar" aria-hidden>{bar.map((part) => <i key={part.look} className={part.look} style={{ flexGrow: part.amount }} />)}</div>
      <dl>
        <div className="stopped"><dt>Stopped</dt><dd>{taka(frozen + held)}</dd><dd><i className="stopped" />{taka(frozen)} frozen</dd>{held > 0 && <dd><i className="held" />{taka(held)} on a temporary hold</dd>}</div>
        <div className="risk"><dt>Not stopped</dt><dd>{taka(atRisk)}</dd><dd><i className="risk" />Not frozen, not cashed out</dd></div>
        <div className="lost"><dt>Lost</dt><dd>{taka(lost)}</dd><dd><i className="lost" />Cashed out</dd></div>
      </dl>
    </div>
  )
}
