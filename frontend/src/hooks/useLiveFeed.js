import { useState, useEffect, useMemo, useRef } from 'react'
import { SPORTS } from '@/lib/sports'
import { isTabVisible } from '@/lib/polling'
import { LEAGUE_SPORT, loadSaved, mergeResponse, save, toGames } from '@/lib/homeFeed'
import { STALE_AFTER_MS } from './useStale'

const API_BASE = import.meta.env.VITE_API_URL || ''
const POLL_MS = 60 * 1000
// Sooner re-checks while the server is still filling in leagues after a
// restart, or isn't answering (it may be waking up).
const PENDING_MS = 3 * 1000
const MAX_RETRY_MS = 30 * 1000
const CLOCK_MS = 15 * 1000
// How long a returning visitor's saved view may stand in for the first
// response before the page says it's out of date.
const FIRST_RESPONSE_GRACE_MS = 5 * 1000

const LEAGUE_KEYS = Object.keys(LEAGUE_SPORT)

// The homepage's data: one /api/home request returns every league, straight
// from the backend's memory (backend/routes/home.py). The last response is
// kept in localStorage, so a returning visitor sees games before the server
// answers. Data older than STALE_AFTER_MS never shows as live (lib/homeFeed.js).
export function useLiveFeed() {
  const [leagues, setLeagues] = useState(loadSaved)
  const [pending, setPending] = useState(LEAGUE_KEYS)
  const [answered, setAnswered] = useState(false)
  const [failed, setFailed] = useState(false)
  const [graceOver, setGraceOver] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const leaguesRef = useRef(leagues)

  useEffect(() => {
    let timer = null
    let stopped = false
    let inFlight = false
    let failures = 0
    let lastLoadAt = 0

    async function load() {
      if (inFlight) return
      inFlight = true
      clearTimeout(timer)
      lastLoadAt = Date.now()
      let delay = POLL_MS
      try {
        const res = await fetch(`${API_BASE}/api/home`)
        if (!res.ok) throw new Error(`/api/home returned ${res.status}`)
        const data = await res.json()
        if (stopped) return
        failures = 0
        leaguesRef.current = mergeResponse(leaguesRef.current, data)
        setLeagues(leaguesRef.current)
        setPending(data.pending)
        setAnswered(true)
        setFailed(false)
        setNow(Date.now())
        save(leaguesRef.current)
        if (data.pending.length) delay = PENDING_MS
      } catch (err) {
        if (stopped) return
        console.warn('useLiveFeed: homepage games failed', err)
        failures += 1
        setFailed(true)
        delay = Math.min(PENDING_MS * 2 ** (failures - 1), MAX_RETRY_MS)
      } finally {
        inFlight = false
        if (!stopped) timer = setTimeout(tick, delay)
      }
    }

    function tick() {
      if (isTabVisible()) load()
      else timer = setTimeout(tick, POLL_MS)
    }

    // Polling idles while the tab is hidden, so catch up on return.
    function onVisible() {
      setNow(Date.now())
      if (isTabVisible() && Date.now() - lastLoadAt >= POLL_MS) load()
    }

    load()
    const clock = setInterval(() => setNow(Date.now()), CLOCK_MS)
    const grace = setTimeout(() => setGraceOver(true), FIRST_RESPONSE_GRACE_MS)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      stopped = true
      clearTimeout(timer)
      clearInterval(clock)
      clearTimeout(grace)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])

  const known = LEAGUE_KEYS.filter(league => leagues[league])
  // A string, so games are only rebuilt when a league crosses the line, not
  // on every clock tick.
  const oldLeagues = known.filter(league => now - leagues[league].asOf > STALE_AFTER_MS).join()

  const gamesByLeague = useMemo(() => {
    const old = new Set(oldLeagues.split(','))
    return Object.fromEntries(
      Object.entries(leagues).map(([league, entry]) => [league, toGames(league, entry, old.has(league))])
    )
  }, [leagues, oldLeagues])

  const games = useMemo(() => LEAGUE_KEYS.flatMap(league => gamesByLeague[league] || []), [gamesByLeague])

  const gamesBySport = useMemo(() => {
    const bySport = Object.fromEntries(Object.keys(SPORTS).map(key => [key, []]))
    LEAGUE_KEYS.forEach(league => bySport[LEAGUE_SPORT[league]].push(...(gamesByLeague[league] || [])))
    return bySport
  }, [gamesByLeague])

  // A sport is loading until every league feeding it (soccer has three) has
  // data or is known to be unavailable, so a slow league with a live game
  // doesn't flash "No games today".
  const loadingSports = useMemo(
    () => new Set(pending.filter(league => !leagues[league]).map(league => LEAGUE_SPORT[league])),
    [pending, leagues]
  )

  const hasData = known.length > 0
  // The page is only as fresh as its stalest league.
  const lastFetched = hasData ? new Date(Math.min(...known.map(league => leagues[league].asOf))) : null
  const isStale = oldLeagues !== '' && (answered || failed || graceOver)
  const loading = !hasData && !failed && (!answered || pending.length > 0)
  const error = !hasData && !loading ? 'Live data unavailable' : null

  return { games, gamesBySport, loadingSports, loading, error, lastFetched, isStale }
}
