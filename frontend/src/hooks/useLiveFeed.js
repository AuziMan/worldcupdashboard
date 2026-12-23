import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { SPORTS } from '@/lib/sports'
import { isTabVisible } from '@/lib/polling'
import { useStale } from './useStale'
import { adaptStandardMatch, adaptUfcFight, adaptF1Session } from '@/lib/liveFeed'

const POLL_INTERVAL = 60 * 1000 // 60 seconds
// One entry per league fetched (wc excluded — dormant until WC 2030 fixtures
// exist) with the adapter that turns its matches() response into our common
// Game shape and the sport tile it belongs under.
const LEAGUES = [
  { league: 'epl', sportKey: 'soccer', adapt: m => adaptStandardMatch(m, 'soccer', 'epl') },
  { league: 'laliga', sportKey: 'soccer', adapt: m => adaptStandardMatch(m, 'soccer', 'laliga') },
  { league: 'mls', sportKey: 'soccer', adapt: m => adaptStandardMatch(m, 'soccer', 'mls') },
  { league: 'mlb', sportKey: 'mlb', adapt: m => adaptStandardMatch(m, 'mlb', 'mlb') },
  { league: 'nba', sportKey: 'nba', adapt: m => adaptStandardMatch(m, 'nba', 'nba') },
  { league: 'nfl', sportKey: 'nfl', adapt: m => adaptStandardMatch(m, 'nfl', 'nfl') },
  { league: 'ncaaf', sportKey: 'ncaaf', adapt: m => adaptStandardMatch(m, 'ncaaf', 'ncaaf') },
  { league: 'ncaam', sportKey: 'ncaam', adapt: m => adaptStandardMatch(m, 'ncaam', 'ncaam') },
  { league: 'ufc', sportKey: 'ufc', adapt: adaptUfcFight },
  { league: 'f1', sportKey: 'f1', adapt: adaptF1Session },
]

const API_BASE = import.meta.env.VITE_API_URL || ''

async function fetchJSON(path) {
  const res = await fetch(`${API_BASE}${path}`)
  if (!res.ok) throw new Error(`${path} returned ${res.status}`)
  return res.json()
}

// Fetches one league's matches for one time slice ("today", "soon" or
// "later" — see backend/scopes.py) and adapts them into our common
// Game shape in one step.
function fetchScope(league, adapt, scope) {
  return fetchJSON(`/api/${league}/matches?range=${scope}`)
    .then(data => ({ games: data.matches.map(adapt), stale: Boolean(data.stale) }))
}

function emptyGamesByLeague() {
  const state = {}
  LEAGUES.forEach(({ league }) => { state[league] = { today: [], soon: [], later: [] } })
  return state
}

function deriveGamesBySport(gamesByLeague) {
  const bySport = {}
  Object.keys(SPORTS).forEach(key => { bySport[key] = [] })
  LEAGUES.forEach(({ league, sportKey }) => {
    const { today, soon, later } = gamesByLeague[league]
    bySport[sportKey] = bySport[sportKey].concat(today, soon, later)
  })
  return bySport
}

// Fans out across all 8 sport tiles at once, but each league loads in three
// waves instead of one: "today" first (live games plus anything else on
// today's date — the one slice that can make the page feel instant, since
// it's a single upstream request even for the ESPN/UFC providers that
// otherwise have to fan out across 91–226 days, see providers/espn.py's
// _day_offsets()), then "soon" (the next two days), then "later" (the
// rest of the window) fill in quietly right after, per league, each once the
// previous wave for that league has landed. There's no separate "past" wave:
// the homepage's Final scores section (lib/homeAgenda.js) only needs games
// from the last ~30 hours, and the "today" slice already covers yesterday +
// today (backend/scopes.py's TODAY_LOOKBACK_DAYS). The dashboards' own Past
// tab still gets the full history from the unscoped endpoint.
//
// Unlike useLeagueData's single-league all-or-nothing load, each league's
// "today" games land in state as soon as THAT league's own request
// resolves, instead of waiting for every one of the 8 to settle — a slow
// provider fills in afterward without blocking the fast ones.
function emptySettledLeagues() {
  const settled = {}
  LEAGUES.forEach(({ league }) => { settled[league] = false })
  return settled
}

export function useLiveFeed() {
  const [gamesByLeague, setGamesByLeague] = useState(emptyGamesByLeague)
  const [settledLeagues, setSettledLeagues] = useState(emptySettledLeagues)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  // Last successful "today" fetch per league. The page is only as fresh as its
  // stalest league: a league whose fetches keep failing must not hide behind
  // the others succeeding.
  const [startedAt] = useState(() => new Date())
  const [lastOkByLeague, setLastOkByLeague] = useState({})
  const lastLoadAt = useRef(0)
  const laterLoadedRef = useRef({})

  // `full` is the initial load (today -> soon -> later). Polls only refetch
  // today + soon — the only games whose state can change — which keeps the
  // per-minute request count (and the per-IP rate limit) down; "later" is
  // only retried if it never landed.
  const load = useCallback((full = true) => {
    lastLoadAt.current = Date.now()
    let todaySettledCount = 0
    let anySucceeded = false

    LEAGUES.forEach(({ league, adapt }) => {
      fetchScope(league, adapt, 'today')
        .then(({ games, stale }) => {
          anySucceeded = true
          // `stale` = backend's last good copy after an upstream failure: show
          // it, but don't count it as a fresh fetch (see useStale).
          if (!stale) setLastOkByLeague(prev => ({ ...prev, [league]: new Date() }))
          setGamesByLeague(prev => ({ ...prev, [league]: { ...prev[league], today: games } }))
        })
        .catch(err => {
          console.warn(`useLiveFeed: ${league} today matches failed`, err)
        })
        .finally(() => {
          todaySettledCount += 1
          setSettledLeagues(prev => ({ ...prev, [league]: true }))
          setLoading(false) // flips false on the first league's "today" to land, not the last
          if (todaySettledCount === LEAGUES.length) {
            setError(anySucceeded ? null : 'Live data unavailable')
          }

          // Only starts once this league's "today" has resolved (success or
          // not) — never gates loading/settled, so a slow "soon"/"later"
          // fetch can't hold up anything the first frame needs.
          fetchScope(league, adapt, 'soon')
            .then(({ games }) => {
              setGamesByLeague(prev => ({ ...prev, [league]: { ...prev[league], soon: games } }))
            })
            .catch(err => {
              console.warn(`useLiveFeed: ${league} soon matches failed`, err)
            })
            .finally(() => {
              if (!full && laterLoadedRef.current[league]) return
              fetchScope(league, adapt, 'later')
                .then(({ games }) => {
                  laterLoadedRef.current[league] = true
                  setGamesByLeague(prev => ({ ...prev, [league]: { ...prev[league], later: games } }))
                })
                .catch(err => {
                  console.warn(`useLiveFeed: ${league} later matches failed`, err)
                })
            })
        })
    })
  }, [])

  useEffect(() => {
    load()
  }, [load])

  useEffect(() => {
    const interval = setInterval(() => {
      if (isTabVisible()) load(false)
    }, POLL_INTERVAL)
    return () => clearInterval(interval)
  }, [load])

  // The interval above idles while the tab is hidden, so a page restored from
  // a background tab would keep showing whatever it last fetched — e.g. a game
  // that was live hours ago. Refetch whenever the tab becomes visible again if
  // the data is a poll-interval old.
  useEffect(() => {
    function onVisible() {
      if (document.visibilityState === 'visible' && Date.now() - lastLoadAt.current >= POLL_INTERVAL) load(false)
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [load])

  const lastFetched = useMemo(() => {
    const times = LEAGUES.map(({ league }) => lastOkByLeague[league] ?? startedAt)
    return new Date(Math.min(...times.map(t => t.getTime())))
  }, [lastOkByLeague, startedAt])
  const isStale = useStale(lastFetched)

  const games = useMemo(
    () => LEAGUES.flatMap(({ league }) => {
      const { today, soon, later } = gamesByLeague[league]
      return [...today, ...soon, ...later]
    }),
    [gamesByLeague]
  )
  const gamesBySport = useMemo(() => deriveGamesBySport(gamesByLeague), [gamesByLeague])

  // A sport counts as "still loading" until every league feeding it (soccer
  // is three: epl + laliga + mls) has settled its "today" wave — otherwise a slow
  // league with a real live game would flash "No games today" the moment a
  // faster, unrelated league finishes first and flips the shared `loading`
  // flag off.
  const loadingSports = useMemo(() => {
    const pending = new Set()
    Object.keys(SPORTS).forEach(sportKey => {
      const settled = LEAGUES.filter(l => l.sportKey === sportKey).every(l => settledLeagues[l.league])
      if (!settled) pending.add(sportKey)
    })
    return pending
  }, [settledLeagues])

  return { games, gamesBySport, loadingSports, loading, error, lastFetched, isStale, refresh: load }
}
