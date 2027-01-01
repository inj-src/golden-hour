import { useState, type FormEvent } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Link } from '@tanstack/react-router'
import { api, query } from '../lib/api'
import { bankName, clock, day, FREEZE_STATUS, plural, statusOf, taka, VERDICTS, when } from '../lib/format'
import type { BankDocument, Correction, Freeze, Notice, Session } from '../lib/types'
import { useLive } from '../lib/useLive'
import { Badge, Banner, ConfirmButton, Empty, Loaded, PageHead, StatusBadge } from '../ui'

export function Freezes({ user, run }: { user: Session; run: string }) {
  const live = useLive<Freeze[]>(`/freezes${query({ run })}`)
  const isAdmin = user.role === 'admin'
  return (
    <>
      <PageHead title="Freezes">{isAdmin ? 'Every freeze at every bank' : "Money locked in your bank's accounts"}, and the document that allowed it.</PageHead>
      <Loaded live={live}>{(freezes) => freezes.length === 0
        ? <Empty title="No freezes yet">Freezes appear here as soon as a bank accepts one.</Empty>
        : <div className="table-wrap"><table>
          <thead><tr><th>Amount</th><th>Status</th>{isAdmin && <th>Bank</th>}<th>Account</th><th>Case</th><th>Allowed by</th><th className="right">Placed</th></tr></thead>
          <tbody>{freezes.map((freeze) => (
            <tr key={freeze.id}>
              <td className="amount-cell">{taka(freeze.amount)}</td>
              <td><StatusBadge status={statusOf(FREEZE_STATUS, freeze.status)} /></td>
              {isAdmin && <td className="nowrap">{bankName(freeze.bank_id)}</td>}
              <td><code>{freeze.account_id}</code></td>
              <td><Link to="/cases/$id" params={{ id: freeze.case_id }}><code>{freeze.case_name}</code></Link> <span className="muted">in {freeze.run}</span></td>
              <td><code>{freeze.document_id}</code></td>
              <td className="right num">{when(freeze.requested_at)}</td>
            </tr>))}</tbody>
        </table></div>}</Loaded>
    </>
  )
}

export function Documents() {
  const live = useLive<BankDocument[]>('/documents')
  const freezes = useLive<Freeze[]>('/freezes')
  const [selected, setSelected] = useState<string | null>(null)
  return (
    <>
      <PageHead title="Documents">The official rules behind every freeze at your bank. Nobody can edit them here.</PageHead>
      <Loaded live={live}>{(documents) => {
        const open = documents.find((item) => item.id === selected) ?? documents.find((item) => !item.replaced_by && !item.run) ?? documents[0]
        if (!open) return <Empty title="No documents">Your bank has no documents in the library.</Empty>
        return (
          <div className={documents.length > 1 ? 'library' : 'library single'}>
            {documents.length > 1 && <nav className="picker" aria-label="Documents">{documents.map((item) => (
              <button key={item.id} aria-current={item.id === open.id} onClick={() => setSelected(item.id)}>
                <span className="head"><span className="strong">{item.title}</span>{item.run ? <Badge tone="info">{item.run} only</Badge> : item.replaced_by && <Badge>Replaced</Badge>}</span>
                <span className="muted">{day(item.effective_on)}, {item.language}</span>
              </button>))}</nav>}
            <Paper document={open} onOpen={setSelected} />
            <aside><h2>Freezes under this rule</h2><UsedIn freezes={freezes.data?.filter((freeze) => freeze.document_id === open.doc_id) ?? null} /></aside>
          </div>
        )
      }}</Loaded>
    </>
  )
}

function Paper({ document, onOpen }: { document: BankDocument; onOpen: (id: string) => void }) {
  const { replaced_by: newer, run } = document
  return (
    <article className="paper">
      {newer && !run && <Banner tone="warn">A newer document replaces this one. See <button className="link" onClick={() => onOpen(newer.id)}>{newer.doc_id}</button>.</Banner>}
      {run && <Banner tone="info">The bank changed this rule during {run}. This version applies to that run only.</Banner>}
      <header>
        <p>{bankName(document.issuer)}</p>
        <h2>{document.title}</h2>
        <dl>
          <div><dt>Reference</dt><dd><code>{document.doc_id}</code></dd></div>
          <div><dt>Issued</dt><dd>{day(document.issued_on)}</dd></div>
          <div><dt>In force from</dt><dd>{day(document.effective_on)}</dd></div>
          <div><dt>Language</dt><dd>{document.language}</dd></div>
        </dl>
      </header>
      <div className="markdown"><Markdown remarkPlugins={[remarkGfm]}>{document.text}</Markdown></div>
    </article>
  )
}

function UsedIn({ freezes }: { freezes: Freeze[] | null }) {
  if (!freezes) return null
  if (!freezes.length) return <p className="muted">No freeze has used this document yet.</p>
  return <>{freezes.map((freeze) => (
    <Link key={freeze.id} to="/cases/$id" params={{ id: freeze.case_id }} className="use">
      <span className="strong num">{taka(freeze.amount)}</span><StatusBadge status={statusOf(FREEZE_STATUS, freeze.status)} />
      <span className="muted"><code>{freeze.account_id}</code> in <code>{freeze.case_name}</code>, {freeze.run}</span>
    </Link>))}</>
}

export function Notices() {
  const live = useLive<Notice[]>('/notices')
  const [editing, setEditing] = useState<Notice | 'new' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const act = async (work: Promise<unknown>) => {
    setError(null)
    try { await work; await live.refresh(); setEditing(null) } catch (problem) { setError((problem as Error).message) }
  }
  return (
    <>
      <PageHead title="Notices" action={editing !== 'new' && <button className="button primary" onClick={() => setEditing('new')}>Add notice</button>}>
        The next customer answer uses these. Notices can't allow a freeze.
      </PageHead>
      {error && <Banner tone="bad">{error}</Banner>}
      {editing === 'new' && <NoticeForm label="New notice" onCancel={() => setEditing(null)} onSave={(draft) => act(api.post('/bank/notices', draft))} />}
      <Loaded live={live}>{(notices) => notices.length === 0 && editing !== 'new'
        ? <Empty title="No notices yet">Add one when something changes, such as your branch hours.</Empty>
        : <>{notices.map((notice) => editing !== 'new' && editing?.id === notice.id
          ? <NoticeForm key={notice.id} label="Edit notice" initial={notice} onCancel={() => setEditing(null)} onSave={(draft) => act(api.put(`/bank/notices/${notice.id}`, draft))} />
          : <div key={notice.id} className="entry">
            <div><h3>{notice.title}</h3><p className="prose">{notice.text}</p><p className="muted">Updated {day(notice.updated_at)} at {clock(notice.updated_at)}</p></div>
            <div className="row"><button className="button" onClick={() => setEditing(notice)}>Edit</button><ConfirmButton label="Remove" confirm="Remove now" onConfirm={() => act(api.delete(`/bank/notices/${notice.id}`))} /></div>
          </div>)}</>}</Loaded>
    </>
  )
}

interface Draft { title: string; body: string }

function NoticeForm({ label, initial, onSave, onCancel }: { label: string; initial?: Notice; onSave: (draft: Draft) => Promise<void>; onCancel: () => void }) {
  const [draft, setDraft] = useState<Draft>({ title: initial?.title ?? '', body: initial?.text ?? '' })
  const [busy, setBusy] = useState(false)
  const submit = async (event: FormEvent) => { event.preventDefault(); setBusy(true); await onSave({ title: draft.title.trim(), body: draft.body.trim() }); setBusy(false) }
  return (
    <form className="form notice-form" aria-label={label} onSubmit={submit}>
      <div className="field"><label htmlFor="title">Title</label><input id="title" className="input" required autoFocus minLength={3} maxLength={120} value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} placeholder="Thursday hours" /></div>
      <div className="field"><label htmlFor="notice">Notice</label><textarea id="notice" className="input" required minLength={3} maxLength={2000} value={draft.body} onChange={(event) => setDraft({ ...draft, body: event.target.value })} placeholder="On Thursday our branches close at 2 PM." /></div>
      <div className="row"><button className="button primary" disabled={busy}>{busy ? 'Saving' : 'Save notice'}</button><button type="button" className="button" onClick={onCancel}>Cancel</button></div>
    </form>
  )
}

export function Corrections() {
  const live = useLive<Correction[]>('/corrections')
  return (
    <>
      <PageHead title="Corrections">Judgements your officers marked as wrong, and the later cases that used each correction.</PageHead>
      <Loaded live={live}>{(items) => items.length === 0
        ? <Empty title="No corrections yet">Open a case and mark a judgement as wrong. Later, similar cases will use your reason.</Empty>
        : <>{items.map((item) => (
          <div key={item.id} className="entry">
            <div><h3>{item.account_id} is now “{statusOf(VERDICTS, item.right_verdict).label}”, not “{statusOf(VERDICTS, item.wrong_verdict).label}”</h3><p className="prose">{item.reason}</p>
              <p className="muted">{item.by}, {day(item.at)}. <Link to="/cases/$id" params={{ id: item.case_id }}>Original case {item.case_name}</Link></p></div>
            <div>{item.used_in.length
              ? <><Badge tone="good">Used in {plural(item.used_in.length, 'case')}</Badge> {item.used_in.map((used) => <Link key={used.id} to="/cases/$id" params={{ id: used.id }}><code>{used.name}</code> </Link>)}</>
              : <Badge>Not used yet</Badge>}</div>
          </div>))}</>}</Loaded>
    </>
  )
}
