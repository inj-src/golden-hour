import { useState, type FormEvent } from 'react'
import { Link, useParams } from '@tanstack/react-router'
import { Brain, ChevronDown, CircleDot, MessageSquare, Search, Send, TriangleAlert, UserRoundCheck, type LucideIcon } from 'lucide-react'
import { api } from '../lib/api'
import { bankName, cityTime, clock, plural, STEP_RESULT, statusOf, taka, usd, VERDICTS } from '../lib/format'
import type { CaseDetail, Decision, JudgedAccount, Session, Step, Verdict } from '../lib/types'
import { useCase } from '../lib/useCases'
import { Badge, Banner, CaseName, Loaded, ResultBadge, Section } from '../ui'
import { MoneyMap } from '../ui/MoneyMap'
import { CaseBadge } from './Cases'

const STEP_ICONS: Record<Step['kind'], LucideIcon> = {
  message: MessageSquare, lookup: Search, llm: Brain, decision: CircleDot, ask: Send, answer: UserRoundCheck, system: TriangleAlert,
}

export function CasePage({ user }: { user: Session }) {
  const { id } = useParams({ from: '/_portal/cases/$id' })
  const live = useCase(id)
  return (
    <>
      <Link to="/cases" className="crumb">Cases</Link>
      <Loaded live={live}>{(detail) => <CaseView key={detail.id} detail={detail} user={user} refresh={live.refresh} />}</Loaded>
    </>
  )
}

function CaseView({ detail, user, refresh }: { detail: CaseDetail; user: Session; refresh: () => Promise<void> }) {
  return (
    <>
      <div className="page-head"><div>
        <div className="case-title"><h1>{detail.title}</h1><CaseBadge item={detail} /></div>
        {detail.summary && <p>{detail.summary}</p>}
      </div></div>
      {detail.urgent_reason && <Banner tone="bad"><strong>Urgent.</strong> {detail.urgent_reason}</Banner>}
      {detail.uncertainties.length > 0 && <Banner tone="warn"><strong>What the system is unsure about</strong><ul>{detail.uncertainties.map((text) => <li key={text}>{text}</li>)}</ul></Banner>}
      <dl className="figures" style={{ marginTop: 20 }}>
        <div><dt>Stolen</dt><dd>{detail.amount_stolen ? taka(detail.amount_stolen) : 'None'}</dd></div>
        <div><dt>{detail.messages_hidden ? 'Frozen at your bank' : 'Frozen'}</dt><dd>{taka(detail.amount_frozen)}</dd></div>
        <div><dt>Open</dt><dd>{cityTime(detail.opened_at)}–{detail.closed_at ? cityTime(detail.closed_at) : 'now'}</dd></div>
        <div><dt>LLM cost</dt><dd>{usd(detail.llm_cost_usd)}</dd><span className="figure-sub num">{plural(detail.llm_calls, 'call')}</span></div>
      </dl>

      {detail.map.nodes.length > 0 && <Section title="Money map"><MoneyMap detail={detail} /></Section>}

      <div className="case-grid">
        <div>
          <Section title="Decisions">{detail.decisions.length
            ? detail.decisions.map((decision) => <DecisionView key={decision.id} decision={decision} />)
            : <p className="muted">No decision yet. The system is still collecting evidence.</p>}</Section>
          <Steps steps={detail.steps} hidden={detail.hidden_steps} />
        </div>
        <aside className="aside">
          <Section title="Details"><dl className="pairs">
            <dt>Case</dt><dd><CaseName name={detail.name} run={detail.run} /></dd>
            <dt>Reported to</dt><dd>{bankName(detail.home_bank)}</dd>
            <dt>Banks involved</dt><dd>{detail.banks.map(bankName).join(', ')}</dd>
          </dl>{detail.banks.length > 1 && <SharedCase user={user} />}</Section>
          {detail.linked_cases.length > 0 && <Section title="Linked cases">
            <p style={{ marginBottom: 12 }}>Money from these victims reached the same account.</p>
            {detail.linked_cases.map((linked) => <div key={linked.id + linked.shared_account} className="message"><Link to="/cases/$id" params={{ id: linked.id }}>Case {linked.name}</Link><div style={{ marginTop: 4 }}><code className="match">{linked.shared_account}</code></div></div>)}
          </Section>}
          {detail.accounts.length > 0 && <Section title="How we judged each account">
            {detail.accounts.map((account) => <AccountView key={account.account_id} account={account} caseId={detail.id} canCorrect={user.bank_id === account.bank_id && account.signals !== null} refresh={refresh} />)}
          </Section>}
          <Section title="Messages">
            {detail.messages.length === 0 && <p className="muted">{detail.messages_hidden ? 'Hidden. They belong to another bank’s customer.' : 'No messages in this case.'}</p>}
            {detail.messages.map((message) => (
              <div key={message.id} className="message">
                <div className="muted">{message.customer}, {bankName(message.bank_id)}, <span className="num">{cityTime(message.at)}</span></div>
                <p className="prose">{message.text || 'No text, only an attachment.'}</p>
                {message.attachments.map((file) => <code key={file}>{file}</code>)}
              </div>
            ))}
          </Section>
          {detail.reply_to_caller && <Section title="Reply to the customer"><p className="prose">{detail.reply_to_caller}</p></Section>}
          {detail.report_to_bank && <Section title="Report to the bank"><p className="prose">{detail.report_to_bank}</p></Section>}
        </aside>
      </div>
    </>
  )
}

/** Says who sees what when a case crosses banks. */
function SharedCase({ user }: { user: Session }) {
  return (
    <details className="more"><summary>Who sees what<ChevronDown size={15} className="chevron" aria-hidden /></summary>
      <div className="shared">
        <p><strong>Every bank involved sees</strong> the route and the amounts, so it can check why it was asked to act.</p>
        <p><strong>{user.bank_id ? 'Your bank alone sees' : 'Each bank alone sees'}</strong> its own customers’ names and messages, and why its own accounts were judged as they were.</p>
      </div>
    </details>
  )
}

function DecisionView({ decision }: { decision: Decision }) {
  const proof = [decision.documents.length && plural(decision.documents.length, 'bank rule'), decision.evidence.length && `${plural(decision.evidence.length, 'piece')} of evidence`].filter(Boolean).join(', ')
  return (
    <article className="decision">
      <header><h3>{decision.title}</h3><time className="num">{decision.city_time}</time></header>
      {decision.reason && <p className="prose">{decision.reason}</p>}
      {proof && <details className="more"><summary>{proof}<ChevronDown size={15} className="chevron" aria-hidden /></summary><dl className="pairs">
        {decision.documents.length > 0 && <><dt>Bank rule</dt><dd>{decision.documents.map((document) => <div key={document.id}>{document.title} <code className="muted">{document.id}</code></div>)}</dd></>}
        {decision.evidence.length > 0 && <><dt>Evidence</dt><dd className="refs">{decision.evidence.map((id) => <code key={id}>{id}</code>)}</dd></>}
      </dl></details>}
    </article>
  )
}

/** The reasons for and against an account, each with its weight, and the officer's way to object. */
function AccountView({ account, caseId, canCorrect, refresh }: { account: JudgedAccount; caseId: string; canCorrect: boolean; refresh: () => Promise<void> }) {
  const verdict = statusOf(VERDICTS, account.verdict)
  const used = account.signals?.find((signal) => signal.code === 'officerCorrection')
  return (
    <div className="judged">
      <header><span className="strong first-upper">{account.account_id}</span><Badge tone={verdict.tone}>{verdict.label}</Badge></header>
      {account.stolen_here > 0 && <p>{taka(account.stolen_here)} of the stolen money is still here.</p>}
      {used && <Banner tone="info"><strong>An officer’s correction changed this.</strong> {used.text}</Banner>}
      {account.signals
        ? <ul>{account.signals.map((signal, index) => <li key={signal.code + index}><span className={`num ${signal.weight > 0 ? 'against' : 'for'}`}>{signal.weight > 0 ? '+' : '−'}{Math.abs(signal.weight)}</span>{signal.text}</li>)}</ul>
        : <p className="muted">Only its own bank can see why.</p>}
      {account.corrections.map((fix) => <p key={fix.id} className="actions"><Badge tone="bad">Marked as wrong</Badge> {statusOf(VERDICTS, fix.right_verdict).label}: {fix.reason}</p>)}
      {canCorrect && account.corrections.length === 0 && <CorrectionForm caseId={caseId} account={account} refresh={refresh} />}
    </div>
  )
}

function CorrectionForm({ caseId, account, refresh }: { caseId: string; account: JudgedAccount; refresh: () => Promise<void> }) {
  const choices = (['INVOLVED', 'INNOCENT'] as const).filter((choice) => choice !== account.verdict)
  const [open, setOpen] = useState(false)
  const [right, setRight] = useState<Verdict>(choices[0]!)
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  if (!open) return <div className="actions"><button className="link" onClick={() => setOpen(true)}>Mark this as wrong</button></div>
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true); setError(null)
    try { await api.post(`/bank/cases/${caseId}/corrections`, { accountId: account.account_id, rightVerdict: right, reason: reason.trim() }); await refresh() }
    catch (problem) { setError((problem as Error).message); setBusy(false) }
  }
  const field = `reason-${account.account_id}`
  return (
    <form className="form correction-form" onSubmit={submit}>
      <div className="field"><label htmlFor={`right-${field}`}>The account</label>
        <select id={`right-${field}`} className="input" value={right} onChange={(event) => setRight(event.target.value as Verdict)}>{choices.map((choice) => <option key={choice} value={choice}>{VERDICTS[choice].label}</option>)}</select></div>
      <div className="field"><label htmlFor={field}>Why is it wrong?</label>
        <textarea id={field} className="input" required minLength={10} maxLength={1000} autoFocus value={reason} onChange={(event) => setReason(event.target.value)} placeholder="This shop has received daily payments for years." />
        <span className="muted">Later cases with a similar account use your reason. This case and its freezes stay as they are.</span></div>
      {error && <p role="alert" style={{ color: 'var(--bad)' }}>{error}</p>}
      <div className="row"><button className="button primary" disabled={busy || reason.trim().length < 10}>{busy ? 'Saving' : 'Save correction'}</button><button type="button" className="button" onClick={() => setOpen(false)}>Cancel</button></div>
    </form>
  )
}

function Steps({ steps, hidden }: { steps: Step[]; hidden: number }) {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  if (!steps.length) return <Section title="Every step"><p className="muted">No steps yet. They appear here as the system works.</p></Section>
  const allOpen = open.size >= steps.length
  const toggle = (id: string) => setOpen((old) => { const next = new Set(old); if (!next.delete(id)) next.add(id); return next })
  return (
    <Section title={`Every step (${steps.length})`} action={<button className="link" onClick={() => setOpen(new Set(allOpen ? [] : steps.map((step) => step.id)))}>{allOpen ? 'Close all' : 'Open all'}</button>}>
      {hidden > 0 && <p className="muted" style={{ marginBottom: 8 }}>{plural(hidden, 'more step')} {hidden === 1 ? 'belongs' : 'belong'} to another bank.</p>}
      <ol className="timeline">{steps.map((step) => <StepRow key={step.id} step={step} open={open.has(step.id)} onToggle={() => toggle(step.id)} />)}</ol>
    </Section>
  )
}

function StepRow({ step, open, onToggle }: { step: Step; open: boolean; onToggle: () => void }) {
  const Icon = STEP_ICONS[step.kind]
  const id = `step-${step.id}`
  return (
    <li>
      <button aria-expanded={open} aria-controls={id} onClick={onToggle}>
        <time dateTime={step.at}>{step.city_time}</time>
        <span className={`icon ${STEP_RESULT[step.result].tone ?? ''}`}><Icon size={15} aria-hidden /></span>
        <span className="head">{step.title}{step.result === 'failed' && <span className="step-meta"><ResultBadge result={step.result} /></span>}</span>
        <ChevronDown size={15} className="chevron" aria-hidden />
      </button>
      <div className="fold" id={id} inert={!open}><div>
        {step.detail && <p className="prose">{step.detail}</p>}
        <p className="refs muted">
          {step.document_ids.length > 0 && <span>Rule {step.document_ids.map((ref) => <code key={ref}>{ref}</code>)}</span>}
          {step.evidence_ids.length > 0 && <span>Evidence {step.evidence_ids.map((ref) => <code key={ref}>{ref}</code>)}</span>}
          <span className="num">Real time {clock(step.at)}</span>
        </p>
        {open && step.data !== null && <details className="more"><summary>Data<ChevronDown size={15} className="chevron" aria-hidden /></summary><pre className="data">{JSON.stringify(step.data, null, 2)}</pre></details>}
      </div></div>
    </li>
  )
}
