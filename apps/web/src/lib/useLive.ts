import { useCallback, useEffect, useRef, useState } from 'react'
import { api, ApiError } from './api'

const POLL_MS = 4000

/** The server says this person may not see the item (any more), so earlier data must leave the screen. */
const isRefused = (error: unknown) => error instanceof ApiError && [401, 403, 404].includes(error.status)

export interface Live<T> { data: T | null; error: Error | null; refresh: () => Promise<void> }

/** Loads a path and keeps it fresh. Earlier data stays on screen when a refresh fails. */
export function useLive<T>(path: string, pollMs: number | null = POLL_MS, tidy?: (data: T) => T): Live<T> {
  const [state, setState] = useState<{ path: string; data: T | null; error: Error | null }>({ path, data: null, error: null })
  const current = useRef(path)
  current.current = path
  const asked = useRef(0)
  const shown = useRef(0)

  const refresh = useCallback(async () => {
    const turn = ++asked.current
    // A slow answer must not replace a newer one.
    const isLate = () => current.current !== path || turn < shown.current
    try {
      const raw = await api.get<T>(path)
      const data = tidy ? tidy(raw) : raw
      if (isLate()) return
      shown.current = turn
      // Most refreshes bring nothing new. Keeping the old data then avoids redrawing the page.
      setState((old) => (old.path === path && !old.error && JSON.stringify(old.data) === JSON.stringify(data) ? old : { path, data, error: null }))
    } catch (error) {
      if (isLate()) return
      shown.current = turn
      setState((old) => ({ path, data: old.path === path && !isRefused(error) ? old.data : null, error: error as Error }))
    }
  }, [path, tidy])

  useEffect(() => {
    let timer: number | undefined
    let stopped = false
    const tick = async () => {
      await refresh()
      if (!stopped && pollMs) timer = window.setTimeout(tick, pollMs)
    }
    void tick()
    return () => { stopped = true; window.clearTimeout(timer) }
  }, [refresh, pollMs])

  const fresh = state.path === path
  return { data: fresh ? state.data : null, error: fresh ? state.error : null, refresh }
}
