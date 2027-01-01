import { useCallback, useEffect, useState } from 'react'
import { ACCESS_CHANGED, readSession } from './api'
import type { Session } from './types'

const CHECK_MS = 5000

export interface RouterContext { user: Session | null; refresh: () => Promise<void> }

export const homeFor = (user: Session): '/overview' | '/cases' => (user.role === 'admin' ? '/overview' : '/cases')

/** Who is signed in. Checked often, so a suspended bank loses its screens without signing out. */
export function useSession() {
  const [state, setState] = useState<{ known: boolean; user: Session | null; error: Error | null }>({ known: false, user: null, error: null })
  const refresh = useCallback(async () => {
    try {
      const user = await readSession()
      setState((old) => (old.known && !old.error && JSON.stringify(old.user) === JSON.stringify(user) ? old : { known: true, user, error: null }))
    } catch (error) { setState((old) => ({ ...old, error: error as Error })) }
  }, [])
  useEffect(() => {
    const check = () => void refresh()
    check()
    const timer = window.setInterval(check, CHECK_MS)
    window.addEventListener(ACCESS_CHANGED, check)
    return () => { window.clearInterval(timer); window.removeEventListener(ACCESS_CHANGED, check) }
  }, [refresh])
  return { ...state, refresh }
}
