import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { query } from '../lib/api'
import { bankName, cityTime, MESSAGE_KIND, plural, statusOf } from '../lib/format'
import type { CustomerMessage, Session } from '../lib/types'
import { useLive } from '../lib/useLive'
import { Empty, Loaded, PageHead, StatusBadge, Tabs } from '../ui'

type Filter = 'all' | 'case' | 'answered'

/** Every customer message and its reply, including those that never needed a case. */
export function Messages({ user, run }: { user: Session; run: string }) {
  const live = useLive<CustomerMessage[]>(`/messages${query({ run })}`)
  const [filter, setFilter] = useState<Filter>('all')
  return (
    <>
      <PageHead title="Messages">{user.role === 'admin' ? 'What customers wrote, and what the service answered.' : 'What your customers wrote, and what the service answered.'}</PageHead>
      <Loaded live={live}>{(messages) => {
        const withCase = messages.filter((message) => message.case_id)
        const without = messages.filter((message) => !message.case_id)
        const shown = filter === 'all' ? messages : filter === 'case' ? withCase : without
        return (
          <>
            <Tabs value={filter} onChange={setFilter} options={[
              { value: 'all', label: 'All', count: messages.length },
              { value: 'case', label: 'In a case', count: withCase.length },
              { value: 'answered', label: 'No case needed', count: without.length },
            ]} />
            {shown.length === 0
              ? <Empty title="No messages here">Customer messages appear here as they arrive.</Empty>
              : shown.map((message) => <MessageRow key={message.id} message={message} />)}
          </>
        )
      }}</Loaded>
    </>
  )
}

function MessageRow({ message }: { message: CustomerMessage }) {
  return (
    <article className="entry">
      <div>
        <p className="muted">{message.customer}, {bankName(message.bank_id)}, <span className="num">{cityTime(message.at)}</span> in {message.run}</p>
        <p className="prose strong-text">{message.text || 'No text, only an attachment.'}</p>
        {message.attachments > 0 && <p className="muted">{plural(message.attachments, 'file')} attached</p>}
        {message.reply
          ? <div className="reply"><span className="muted">Reply</span><p className="prose">{message.reply}</p>
            {message.source_ids?.length > 0 && <p className="muted">Based on {message.source_ids.map((id) => <code key={id}>{id} </code>)}</p>}</div>
          : <p className="muted reply-pending">{message.case_id ? 'The reply is sent when the case closes.' : 'No reply yet.'}</p>}
      </div>
      <div className="entry-side">
        <StatusBadge status={statusOf(MESSAGE_KIND, message.kind)} />
        {message.case_id && <Link to="/cases/$id" params={{ id: message.case_id }}><code>{message.case_name}</code></Link>}
      </div>
    </article>
  )
}
