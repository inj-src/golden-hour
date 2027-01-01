import { Fragment, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { ChevronDown } from 'lucide-react'
import { query } from '../lib/api'
import { clock, latency, plural, tokens, usd } from '../lib/format'
import type { CaseSummary, LlmCall } from '../lib/types'
import { useCases } from '../lib/useCases'
import { useLive } from '../lib/useLive'
import { Badge, CaseName, Empty, Loaded, PageHead, Section } from '../ui'

type SortKey = 'cost' | 'tokens' | 'recent'

const add = (calls: LlmCall[]) => calls.reduce((total, call) => ({
  cost: total.cost + call.cost_usd, input: total.input + call.input_tokens, output: total.output + call.output_tokens, ms: total.ms + call.latency_ms,
}), { cost: 0, input: 0, output: 0, ms: 0 })

function groupBy(calls: LlmCall[], key: (call: LlmCall) => string) {
  const groups = new Map<string, LlmCall[]>()
  for (const call of calls) groups.set(key(call), [...(groups.get(key(call)) ?? []), call])
  return groups
}

/** What the LLM cost, by what it did and by case. Every figure is added up from the recorded calls. */
export function Costs({ run }: { run: string }) {
  const calls = useLive<LlmCall[]>(`/admin/costs${query({ run })}`, 10_000)
  const cases = useCases(run)
  return (
    <>
      <PageHead title="LLM cost">Tracing the money and applying the bank rules is done in code and costs nothing. Only these calls are paid.</PageHead>
      <Loaded live={calls}>{(all) => <Loaded live={cases}>{(items) => all.length ? <Breakdown calls={all} cases={items} /> : <Empty title="No LLM calls yet">They appear here when the first message arrives.</Empty>}</Loaded>}</Loaded>
    </>
  )
}

function Breakdown({ calls, cases }: { calls: LlmCall[]; cases: CaseSummary[] }) {
  const total = add(calls)
  const inCases = add(calls.filter((call) => call.case_id))
  const cached = calls.reduce((sum, call) => sum + call.cached_tokens, 0)
  const models = [...new Set(calls.map((call) => call.model))]
  return (
    <>
      <dl className="figures">
        <div><dt>Total</dt><dd>{usd(total.cost)}</dd><span className="figure-sub num">{plural(calls.length, 'call')} to {models.join(', ')}</span></div>
        <div><dt>Average per case</dt><dd>{usd(cases.length ? inCases.cost / cases.length : 0)}</dd><span className="figure-sub num">{plural(cases.length, 'case')}</span></div>
        <div><dt>Questions and bank rules</dt><dd>{usd(total.cost - inCases.cost)}</dd><span className="figure-sub">Calls that belong to no case</span></div>
        <div><dt>Tokens</dt><dd>{tokens(total.input + total.output)}</dd><span className="figure-sub num">{tokens(total.output)} written, {tokens(cached)} read from cache</span></div>
      </dl>
      <Tasks calls={calls} />
      <CaseCosts calls={calls} cases={cases} />
    </>
  )
}

function Tasks({ calls }: { calls: LlmCall[] }) {
  const rows = [...groupBy(calls, (call) => call.task)].map(([task, list]) => ({ task, count: list.length, ...add(list) })).sort((a, b) => b.cost - a.cost)
  const most = Math.max(...rows.map((row) => row.cost), 0.0001)
  return (
    <Section title="Cost by task">
      <div className="table-wrap"><table>
        <thead><tr><th>Task</th><th style={{ width: '24%' }}><span className="sr">Share</span></th><th className="right">Cost</th><th className="right">Calls</th><th className="right">Tokens per call</th><th className="right">Time per call</th></tr></thead>
        <tbody>{rows.map((row) => (
          <tr key={row.task}>
            <td className="strong first-upper">{row.task}</td>
            <td><Bar share={row.cost / most} /></td>
            <td className="right amount-cell">{usd(row.cost)}</td>
            <td className="right num">{row.count}</td>
            <td className="right num">{tokens(Math.round((row.input + row.output) / row.count))}</td>
            <td className="right num">{latency(row.ms / row.count)}</td>
          </tr>
        ))}</tbody>
      </table></div>
    </Section>
  )
}

const Bar = ({ share }: { share: number }) => <div className="mini-bar"><span style={{ width: `${Math.max(share * 100, share > 0 ? 3 : 0)}%`, background: 'var(--accent)' }} /></div>

function CaseCosts({ calls, cases }: { calls: LlmCall[]; cases: CaseSummary[] }) {
  const [sortBy, setSortBy] = useState<SortKey>('cost')
  const [open, setOpen] = useState<string | null>(null)
  const byCase = groupBy(calls.filter((call) => call.case_id), (call) => call.case_id!)
  const rows = cases.map((item) => { const list = byCase.get(item.id) ?? []; return { item, list, ...add(list) } })
  rows.sort((a, b) => (sortBy === 'cost' ? b.cost - a.cost : sortBy === 'tokens' ? b.input + b.output - a.input - a.output : b.item.updated_at.localeCompare(a.item.updated_at)))
  const most = Math.max(...rows.map((row) => row.cost), 0.0001)
  return (
    <Section title="Cost of each case" action={
      <select className="input" aria-label="Sort cases" value={sortBy} onChange={(event) => setSortBy(event.target.value as SortKey)}>
        <option value="cost">Highest cost</option><option value="tokens">Most tokens</option><option value="recent">Most recent</option>
      </select>
    }>
      <div className="table-wrap"><table>
        <thead><tr><th style={{ width: 28 }}><span className="sr">Calls</span></th><th>Cost</th><th style={{ width: '20%' }}><span className="sr">Share</span></th><th>Case</th><th className="right">Calls</th><th className="right">Tokens</th></tr></thead>
        <tbody>{rows.map(({ item, list, cost, input, output }) => {
          const expanded = open === item.id && list.length > 0
          const toggle = list.length ? () => setOpen(expanded ? null : item.id) : undefined
          return (
            <Fragment key={item.id}>
              <tr className={toggle ? `clickable${expanded ? ' is-open' : ''}` : undefined} onClick={toggle}>
                <td>{toggle && <button type="button" className="row-toggle" aria-expanded={expanded} aria-label={`Show the calls of ${item.title}`} onClick={(event) => { event.stopPropagation(); toggle() }}><ChevronDown size={15} className="chevron" aria-hidden /></button>}</td>
                <td className="amount-cell">{usd(cost)}</td>
                <td><Bar share={cost / most} /></td>
                <td><Link to="/cases/$id" params={{ id: item.id }} className="strong" onClick={(event) => event.stopPropagation()}>{item.title}</Link> <CaseName name={item.name} run={item.run} /></td>
                <td className="right num">{list.length}</td>
                <td className="right num">{tokens(input + output)}</td>
              </tr>
              {expanded && <tr className="receipt-row"><td colSpan={6}><Receipt calls={list} /></td></tr>}
            </Fragment>
          )
        })}</tbody>
      </table></div>
    </Section>
  )
}

function Receipt({ calls }: { calls: LlmCall[] }) {
  return (
    <div className="receipt"><table className="receipt-table">
      <thead><tr><th>Time</th><th>Task</th><th className="right">Tokens read</th><th className="right">Tokens written</th><th className="right">Took</th><th className="right">Cost</th></tr></thead>
      <tbody>{calls.map((call) => (
        <tr key={call.id}>
          <td className="num muted nowrap">{clock(call.at)}</td>
          <td><span className="first-upper">{call.task}</span> {!call.ok && <Badge tone="bad">Failed</Badge>}</td>
          <td className="right num">{call.input_tokens.toLocaleString('en-US')}</td>
          <td className="right num">{call.output_tokens.toLocaleString('en-US')}</td>
          <td className="right num">{latency(call.latency_ms)}</td>
          <td className="right amount-cell">{usd(call.cost_usd)}</td>
        </tr>
      ))}</tbody>
    </table></div>
  )
}
