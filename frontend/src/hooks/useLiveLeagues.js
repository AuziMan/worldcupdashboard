import { useCallback, useEffect, useState } from 'react'
import { isTabVisible } from '@/lib/polling'
import { useRefetchOnVisible } from './useRefetchOnVisible'

const POLL_INTERVAL = 60 * 1000
const API_BASE = import.meta.env.VITE_API_URL || ''

// { leagueKey: liveGameCount } for the given leagues, from one lightweight
// request (backend /api/live reads the already-cached "today" slices). Lets a
// dashboard flag live games in leagues it isn't currently showing. A league
// the backend couldn't answer for is simply absent — unknown, not zero.
// Returns null until the first answer, and keeps the last answer if a later
// poll fails (it only drives a dot, so briefly old is harmless).
export function useLiveLeagues(leagues) {
  const [counts, setCounts] = useState(null)
  const query = leagues.join(',')

  const load = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE}/api/live?leagues=${query}`)
      if (!res.ok) return
      const data = await res.json()
      setCounts(data.live || {})
    } catch {
      // keep previous counts
    }
  }, [query])

  useEffect(() => {
    load()
    const id = setInterval(() => { if (isTabVisible()) load() }, POLL_INTERVAL)
    return () => clearInterval(id)
  }, [load])

  useRefetchOnVisible(load)

  return counts
}
