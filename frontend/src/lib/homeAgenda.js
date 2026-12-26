import { isUpcomingGame, byUtcDateAsc, dayOffset } from './liveFeed'

// Finished games stay on the homepage for this long after they start, so
// someone opening the app the morning after can still see last night's
// score. Must stay inside what the backend's `?range=today` slice returns
// (yesterday + today in UTC, so at least 24h back — see backend/scopes.py):
// 30h is within that for every time of day.
export const FINAL_WINDOW_MS = 30 * 60 * 60 * 1000
// How many calendar days ahead the agenda lists upcoming games.
export const HORIZON_DAYS = 6

function byUtcDateDesc(a, b) {
  return b.utcDate - a.utcDate
}

function dayLabel(date, now) {
  const offset = dayOffset(date, now)
  if (offset === 1) return 'Tomorrow'
  return date.toLocaleDateString([], { weekday: 'long' })
}

function daySub(date) {
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' })
}

// Turns the flat game list into the homepage's ordered sections:
//   My teams  -> any game (live, upcoming, final) involving a favorited team
//   Live now  -> everything else in progress
//   In progress  -> was live when last updated, but that was too long ago to
//                   call live (`isDelayed`, see lib/homeFeed.js)
//   Up next today / Tomorrow / Saturday ...  -> upcoming, by local calendar day
//   Final scores -> recently finished
// A game appears once: in My teams if it qualifies, otherwise in its own
// section. `isFavoriteGame` is injected so this stays a pure function.
export function buildAgenda(games, { sportKey = 'all', isFavoriteGame = () => false, now = new Date() } = {}) {
  const seen = new Set()
  const pool = []
  for (const g of games) {
    if (seen.has(g.id)) continue
    seen.add(g.id)
    if (sportKey !== 'all' && g.sportKey !== sportKey) continue
    pool.push(g)
  }

  const nowMs = now.getTime()
  const live = pool.filter(g => g.isLive)
  const delayed = pool.filter(g => g.isDelayed).sort(byUtcDateAsc)
  const upcoming = pool
    .filter(g => isUpcomingGame(g) && dayOffset(g.utcDate, now) <= HORIZON_DAYS)
    .sort(byUtcDateAsc)
  const finals = pool
    .filter(g => g.isFinal && g.utcDate <= nowMs && nowMs - g.utcDate <= FINAL_WINDOW_MS)
    .sort(byUtcDateDesc)

  const groups = []

  const mine = [...live, ...delayed, ...upcoming, ...finals].filter(isFavoriteGame)
  const mineIds = new Set(mine.map(g => g.id))
  if (mine.length) groups.push({ key: 'mine', label: 'My teams', tone: 'mine', games: mine })

  const rest = list => list.filter(g => !mineIds.has(g.id))

  const liveRest = rest(live)
  if (liveRest.length) groups.push({ key: 'live', label: 'Live now', tone: 'live', games: liveRest })

  const delayedRest = rest(delayed)
  if (delayedRest.length) {
    groups.push({ key: 'delayed', label: 'In progress', sub: 'Getting the latest scores', games: delayedRest })
  }

  const upcomingRest = rest(upcoming)
  const byDay = new Map()
  for (const g of upcomingRest) {
    const offset = Math.max(dayOffset(g.utcDate, now), 0)
    if (!byDay.has(offset)) byDay.set(offset, [])
    byDay.get(offset).push(g)
  }
  const finalsRest = rest(finals)
  for (const [offset, list] of [...byDay.entries()].sort((a, b) => a[0] - b[0])) {
    const first = list[0].utcDate
    groups.push({
      key: `day-${offset}`,
      label: offset === 0 ? 'Up next today' : dayLabel(first, now),
      sub: daySub(first),
      games: list,
    })
    // Final scores sit right after today's remaining games, before tomorrow.
    if (offset === 0 && finalsRest.length) {
      groups.push({ key: 'final', label: 'Final scores', sub: 'Last day or so', games: finalsRest })
    }
  }
  if (finalsRest.length && !groups.some(g => g.key === 'final')) {
    const at = groups.findIndex(g => g.key.startsWith('day-'))
    const group = { key: 'final', label: 'Final scores', sub: 'Last day or so', games: finalsRest }
    if (at === -1) groups.push(group)
    else groups.splice(at, 0, group)
  }

  return groups
}

// Games per sport on the viewer's local calendar day: everything live, still
// to come today, or already finished today. Finals count so a sport doesn't
// slide down the filter row as its evening games end. Drives both the filter
// badges and their order (see orderSportsByActivity).
export function countTodayBySport(games, now = new Date()) {
  const counts = {}
  const seen = new Set()
  for (const g of games) {
    if (seen.has(g.id)) continue
    seen.add(g.id)
    const today = dayOffset(g.utcDate, now) === 0
    if (g.isLive || g.isDelayed || (today && (g.isFinal || isUpcomingGame(g)))) {
      counts[g.sportKey] = (counts[g.sportKey] || 0) + 1
    }
  }
  return counts
}

// Busiest sport first. Ties (including every sport with nothing today) keep the
// caller's order — the user's own sport order from useSportOrder — so the row
// only moves when counts actually differ.
export function orderSportsByActivity(order, counts) {
  return order
    .map((key, index) => ({ key, index }))
    .sort((a, b) => (counts[b.key] || 0) - (counts[a.key] || 0) || a.index - b.index)
    .map(x => x.key)
}
