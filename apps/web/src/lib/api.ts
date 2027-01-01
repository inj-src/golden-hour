import type { Session } from './types'

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  constructor(status: number, code: string, message: string) { super(message); this.status = status; this.code = code }
}

/** Fired when the server refuses a request, so the app checks the session at once. */
export const ACCESS_CHANGED = 'access-changed'
/** Without a limit, one request that never ends would stop a page from updating. */
const TIMEOUT_MS = 10_000

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE'

const MESSAGES: Record<string, string> = {
  BAD_REQUEST: 'Something in the form is missing or too short.', NOT_FOUND: 'We couldn’t find that.', SAME_VERDICT: 'The system already judged it that way.',
  NOT_APPROVED: 'Your bank can’t use the portal now.', SIGN_IN: 'Your session has ended. Sign in again.', NOBODY_APPLIED: 'Nobody at this bank has an account.',
}

async function send(method: Method, path: string, body?: unknown): Promise<unknown> {
  const response = await fetch(`/api${path}`, {
    method,
    credentials: 'same-origin',
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).catch(() => { throw new ApiError(0, 'offline', method === 'GET' ? 'The server is not answering.' : 'The server did not answer. Check whether the change was saved before you try again.') })
  const text = await response.text()
  let data: { error?: string; message?: string } | null = null
  try { data = JSON.parse(text) } catch { /* handled below */ }
  if (!response.ok) {
    const code = data?.error ?? 'UNKNOWN'
    throw new ApiError(response.status, code, MESSAGES[code] ?? data?.message ?? `The server had a problem (error ${response.status}).`)
  }
  // A page of HTML instead of data means the request never reached the service.
  if (method === 'GET' && data === null && text !== 'null') throw new ApiError(response.status, 'bad_answer', 'The server sent an answer we can’t read.')
  return data
}

async function request<T>(method: Method, path: string, body?: unknown): Promise<T> {
  try { return await send(method, path, body) as T } catch (error) {
    if (error instanceof ApiError && (error.status === 401 || error.status === 403) && !path.startsWith('/auth/')) window.dispatchEvent(new Event(ACCESS_CHANGED))
    throw error
  }
}

/** Everything a page reads is under /portal. Changes go to the bank's or the admin's own addresses. */
export const api = {
  get: <T>(path: string) => request<T>('GET', `/portal${path}`),
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, body ?? {}),
  put: <T>(path: string, body: unknown) => request<T>('PUT', path, body),
  delete: (path: string) => request<void>('DELETE', path),
}

type Me = { name: string; email: string; role: 'ADMIN' | 'OFFICER'; bankId: Session['bank_id']; bankStatus: string | null }

export async function readSession(): Promise<Session | null> {
  const me = await request<Me | null>('GET', '/me')
  return me && {
    role: me.role === 'ADMIN' ? 'admin' : 'officer', name: me.name, email: me.email, bank_id: me.bankId,
    status: me.role === 'ADMIN' ? 'approved' : (me.bankStatus ?? 'PENDING').toLowerCase() as Session['status'],
  }
}

export const signIn = (form: Record<string, string>) => request('POST', '/auth/sign-in/email', form).catch((error: ApiError) => {
  if (error.status === 429) throw new ApiError(429, error.code, 'Too many tries. Wait a minute.')
  if (error.status === 401) throw new ApiError(401, error.code, 'The email or the password is wrong.')
  throw error
})
export const signUp = (form: Record<string, string>) => request('POST', '/auth/sign-up/email', form)
export const signOut = () => request('POST', '/auth/sign-out', {})

/** Builds a query string, leaving out empty values. */
export function query(params: Record<string, string | null | undefined>): string {
  const filled = Object.entries(params).filter((entry): entry is [string, string] => Boolean(entry[1]))
  return filled.length ? `?${new URLSearchParams(filled)}` : ''
}
