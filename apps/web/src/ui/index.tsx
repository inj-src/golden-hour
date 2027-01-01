import { useState, type ReactNode } from 'react'
import { AlertTriangle, Check, ChevronDown, CircleAlert, Info, WifiOff } from 'lucide-react'
import { ApiError } from '../lib/api'
import type { Live } from '../lib/useLive'
import { STEP_RESULT, type StatusView, type Tone } from '../lib/format'
import type { StepResult } from '../lib/types'

export function Badge({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`badge ${tone}`}>{children}{tone === 'good' && <Check size={12} strokeWidth={2.5} aria-hidden />}</span>
}

export function StatusBadge({ status }: { status: StatusView }) {
  return <span className={`badge ${status.tone}`}><status.icon size={12} strokeWidth={2.25} aria-hidden />{status.label}</span>
}

export function ResultBadge({ result }: { result: StepResult }) {
  const { label, tone } = STEP_RESULT[result] ?? { label: result, tone: null }
  return tone ? <Badge tone={tone}>{label}</Badge> : <span className="muted">{label}</span>
}

const BANNER_ICONS = { info: Info, warn: AlertTriangle, bad: CircleAlert }

export function Banner({ tone, children }: { tone: keyof typeof BANNER_ICONS; children: ReactNode }) {
  const Icon = BANNER_ICONS[tone]
  return <div className={`banner ${tone}`}><Icon size={16} aria-hidden /><div>{children}</div></div>
}

/** The city's number for a case. It repeats between runs, so the run comes with it. */
export const CaseName = ({ name, run }: { name: string; run: string }) => <code className="muted nowrap">{name} in {run}</code>

export function PageHead({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="page-head">
      <div><h1>{title}</h1>{children && <p>{children}</p>}</div>
      {action}
    </div>
  )
}

export function Section({
  title, action, children, open = true, onToggle, summary,
}: {
  title: string; action?: ReactNode; children: ReactNode; open?: boolean; onToggle?: () => void; summary?: string
}) {
  if (!onToggle) {
    return <section className="section"><header><h2>{title}</h2>{action}</header>{children}</section>
  }
  return (
    <section className={`section${open ? '' : ' is-collapsed'}`}>
      <header>
        <button type="button" className="section-toggle" aria-expanded={open} onClick={onToggle}>
          <ChevronDown size={16} className="chevron" aria-hidden />
          <h2>{title}</h2>
          {!open && summary && <span className="section-summary num">{summary}</span>}
        </button>
        {action}
      </header>
      <div className="section-fold" inert={!open}>
        <div>{children}</div>
      </div>
    </section>
  )
}

export function Empty({ title, children }: { title: string; children: ReactNode }) {
  return <div className="empty"><h3>{title}</h3><p>{children}</p></div>
}

/** Shows loading and error states, then hands loaded data to its child. */
export function Loaded<T>({ live, children }: { live: Live<T>; children: (data: T) => ReactNode }) {
  if (live.data === null) {
    if (!live.error) return <div className="skeleton" role="status" aria-label="Loading"><i /><i /><i /><i /><i /></div>
    if (live.error instanceof ApiError && live.error.status === 404) return <Empty title="We couldn’t find that">It may not exist, or it may belong to another bank.</Empty>
    return (
      <Empty title="This page could not load">
        {live.error.message} <button className="link" onClick={() => void live.refresh()}>Try again</button>
      </Empty>
    )
  }
  return (
    <>
      {live.error && <div className="banner warn" role="status"><WifiOff size={16} aria-hidden /><div>{live.error.message} You are seeing the last data we received while we try again.</div></div>}
      {children(live.data)}
    </>
  )
}

export function Tabs<T extends string>({ value, onChange, options }: {
  value: T; onChange: (value: T) => void; options: { value: T; label: string; count?: number }[]
}) {
  return (
    <div className="tabs" role="tablist">
      {options.map((option) => (
        <button key={option.value} role="tab" aria-selected={option.value === value} onClick={() => onChange(option.value)}>
          {option.label}{option.count !== undefined && <span className="num"> {option.count}</span>}
        </button>
      ))}
    </div>
  )
}

/** Asks once more before something that is hard to undo. */
export function ConfirmButton({ label, confirm, onConfirm }: { label: string; confirm: string; onConfirm: () => Promise<unknown> }) {
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  if (!asking) return <button className="button danger" onClick={() => setAsking(true)}>{label}</button>
  const run = async () => { setBusy(true); await onConfirm(); setBusy(false); setAsking(false) }
  return <span className="row"><button className="button danger" autoFocus disabled={busy} onClick={() => void run()}>{confirm}</button><button className="button" disabled={busy} onClick={() => setAsking(false)}>Cancel</button></span>
}

/** Shown when a page breaks. The menu still works, so people can go elsewhere. */
export function PageError() {
  return <Empty title="This page could not be shown">Something in the data was not what we expected. <button className="link" onClick={() => window.location.reload()}>Reload the page</button></Empty>
}
