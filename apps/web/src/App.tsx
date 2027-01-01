import { useEffect, useRef } from 'react'
import { RouterProvider } from '@tanstack/react-router'
import { useSession } from './lib/session'
import { router } from './router'
import { Loaded } from './ui'

export function App() {
  const { known, user, error, refresh } = useSession()
  const userKey = known ? (user ? `${user.email}:${user.role}:${user.status}` : 'signed-out') : null
  const previousKey = useRef<string | null>(null)
  useEffect(() => {
    if (userKey === null) return
    if (previousKey.current !== null && previousKey.current !== userKey) void router.invalidate()
    previousKey.current = userKey
  }, [userKey])

  if (!known) return <Loaded live={{ data: null, error, refresh }}>{() => null}</Loaded>
  return <RouterProvider router={router} context={{ user, refresh }} />
}
