import { adaptStandardMatch, adaptUfcFight, adaptF1Session, isUpcomingGame } from './liveFeed'
import { isLiveStatus } from './matchFormat'

// Pure logic behind hooks/useLiveFeed.js: turning /api/home responses into
// games, saving the last one, and never passing off old data as live.

// Every homepage league and the sport tile it belongs under. Must match
// HOME_LEAGUES in backend/config.py.
export const LEAGUE_SPORT = {
  epl: 'soccer', laliga: 'soccer', ucl: 'soccer', mls: 'soccer', mlb: 'mlb', nba: 'nba', nfl: 'nfl',
  nhl: 'nhl', ncaaf: 'ncaaf', ncaam: 'ncaam', ufc: 'ufc', f1: 'f1',
}

const STORAGE_KEY = 'gamefold-home-v1'
// Older than this, a saved view is more confusing than a short wait.
const MAX_SAVED_AGE_MS = 12 * 60 * 60 * 1000
// A game whose start is this far behind old data has ended, whatever it says.
const MAX_DELAYED_MS = 8 * 60 * 60 * 1000

function adapt(match, league) {
  if (league === 'ufc') return adaptUfcFight(match)
  if (league === 'f1') return adaptF1Session(match)
  return adaptStandardMatch(match, LEAGUE_SPORT[league], league)
}

// `previous` leagues survive unless the response has newer data for them: a
// server that just restarted may know less than the page already shows.
// Ages, not timestamps, so a wrong clock on the viewer's device can't matter.
export function mergeResponse(previous, response, now = Date.now()) {
  const next = { ...previous }
  Object.entries(response.leagues).forEach(([league, { age, matches }]) => {
    if (!LEAGUE_SPORT[league]) return
    const asOf = now - age * 1000
    if (!next[league] || asOf >= next[league].asOf) next[league] = { asOf, matches }
  })
  return next
}

export function loadSaved(now = Date.now()) {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY)) || {}
    return Object.fromEntries(Object.entries(saved).filter(([league, entry]) =>
      LEAGUE_SPORT[league] && Array.isArray(entry?.matches) && now - entry.asOf < MAX_SAVED_AGE_MS
    ))
  } catch {
    return {}
  }
}

export function save(leagues) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(leagues))
  } catch {
    // Storage blocked or full: the next visit just waits for the server.
  }
}

// With old data, a game that was live, or has been due to start since, is in
// an unknown state now. It becomes `isDelayed`: shown with the time its score
// is from, never as live, final or upcoming. (It has to be read from the raw
// status: adaptStandardMatch turns a long-running "live" game into a final,
// which would present an old mid-game score as the result.)
export function toGames(league, { asOf, matches }, isOld, now = Date.now()) {
  return matches.flatMap(match => {
    const game = adapt(match, league)
    if (!isOld) return [game]
    const unknown = isLiveStatus(match.status) || (isUpcomingGame(game) && game.utcDate <= now)
    if (!unknown) return [game]
    if (now - game.utcDate > MAX_DELAYED_MS) return []
    return [{ ...game, status: 'UNKNOWN', isLive: false, isFinal: false, isDelayed: true, asOf: new Date(asOf) }]
  })
}
