import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { isTabVisible } from '@/lib/polling'
import { useRefetchOnVisible } from './useRefetchOnVisible'
import { useStale } from './useStale'
import { loadMatchesStaged, upsertMatches, FULL_STAGES, POLL_STAGES } from '@/lib/stagedMatches'

const INTERVAL_DEFAULT = 60 * 1000
const INTERVAL_LIVE = 60 * 1000

function hasLiveSessions(matchData) {
  return matchData?.matches?.some(m => m.status === 'IN_PLAY') ?? false
}

// Preserve JS reference identity for sessions whose status and times haven't changed,
// so React.memo on SessionCard can skip re-renders.
function mergeSessions(prev, next) {
  if (!prev?.matches) return next
  const prevById = new Map(prev.matches.map(m => [m.id, m]))
  let changed = false
  const merged = next.matches.map(m => {
    const old = prevById.get(m.id)
    if (old && old.status === m.status && old.utcDate === m.utcDate && old.endDate === m.endDate) return old
    changed = true
    return m
  })
  if (!changed) return prev
  return { ...next, matches: merged }
}

const API_BASE = import.meta.env.VITE_API_URL || ''

async function fetchJSON(path) {
  const res = await fetch(`${API_BASE}${path}`)
  if (!res.ok) throw new Error(`${path} returned ${res.status}`)
  return res.json()
}

export function useF1Data() {
  const [matches, setMatches] = useState(null)
  const [standings, setStandings] = useState(null)
  const [loading, setLoading] = useState(true)
  // Today's sessions land first and are usually none; until the full schedule
  // has been tried, an empty list doesn't mean there are no races.
  const [scheduleLoaded, setScheduleLoaded] = useState(false)
  const [error, setError] = useState(null)
  const [standingsError, setStandingsError] = useState(null)
  const [lastFetched, setLastFetched] = useState(null)
  const intervalRef = useRef(null)
  const inFlightRef = useRef(false)
  // False until a load has fetched every stage; polls only refresh
  // today/soon, so an incomplete load is retried in full on the next poll.
  const fullyLoadedRef = useRef(false)

  const load = useCallback(async (showLoading = false) => {
    if (inFlightRef.current && !showLoading) return
    inFlightRef.current = true
    if (showLoading) setLoading(true)
    setError(null)

    // Standings land independently so they never hold up the first paint of
    // today's games.
    fetchJSON('/api/f1/standings')
      .then(data => { setStandings(data); setStandingsError(null) })
      .catch(err => setStandingsError(err.message))

    try {
      const full = showLoading || !fullyLoadedRef.current
      const complete = await loadMatchesStaged(
        fetchJSON,
        'f1',
        data => {
          setMatches(prev => mergeSessions(prev, upsertMatches(prev, data)))
          // A backend response flagged `stale` is its last good copy after an
          // upstream failure — not fresh, so don't advance "last updated".
          if (!data.stale) setLastFetched(new Date())
          setLoading(false)
        },
        full ? FULL_STAGES : POLL_STAGES
      )
      if (full) {
        fullyLoadedRef.current = complete
        setScheduleLoaded(true)
      }
    } catch (err) {
      setError(err.message)
    } finally {
      inFlightRef.current = false
      setLoading(false)
    }
  }, [])

  const isStale = useStale(lastFetched)
  const isLiveMode = useMemo(() => hasLiveSessions(matches), [matches])

  useEffect(() => {
    if (intervalRef.current) clearInterval(intervalRef.current)
    const interval = isLiveMode ? INTERVAL_LIVE : INTERVAL_DEFAULT
    intervalRef.current = setInterval(() => {
      if (isTabVisible()) load(false)
    }, interval)
    return () => clearInterval(intervalRef.current)
  }, [isLiveMode, load])

  useEffect(() => {
    load(true)
  }, [load])

  useRefetchOnVisible(useCallback(() => load(false), [load]))

  return { matches, standings, standingsError, loading, scheduleLoaded, error, lastFetched, isStale, isLiveMode, refresh: () => load(true) }
}
