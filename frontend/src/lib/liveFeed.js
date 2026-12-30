import { isLiveStatus, estimateSoccerMinute, effectiveStatus, formatEstimatedMinute } from './matchFormat'

// Normalized shape every homepage component (agenda/tile) reads, regardless of
// which backend provider the game came from:
//   { id, sportKey, leagueKey, leagueLabel, status, utcDate, isLive, isFinal,
//     home, away, homeScore, awayScore,            // team objects + scores (soccer/MLB/NBA/NFL/NCAA)
//     labelLeft, labelRight, imageLeft, imageRight, scoreText, statusText }
// labelRight/imageRight are null for F1 (one session, no "away" side) —
// that's the only conditional renderers need (paired vs. single-entity).
// resultText is UFC's method of victory, or NHL's OT/SO. UFC adds winner
// ('left' | 'right' | null).
// home/away are null for UFC/F1: there's no team to favorite.

const LEAGUE_LABELS = { epl: 'EPL', laliga: 'La Liga', ucl: 'UCL', mls: 'MLS' }

export function adaptStandardMatch(match, sportKey, leagueKey) {
  const { id, utcDate, homeTeam, awayTeam, score, minute, period, decidedIn } = match
  const status = effectiveStatus(match, leagueKey)
  const kickoff = new Date(utcDate)
  const live = isLiveStatus(status)
  const homeScore = score?.fullTime?.home
  const awayScore = score?.fullTime?.away
  const hasScore = homeScore != null && awayScore != null
  const elapsed = live && !period ? (minute ?? estimateSoccerMinute(kickoff, status)) : null
  // A real provider minute is shown as-is; the wall-clock guess is marked
  // approximate (and halftime is exactly 45').
  const approx = minute == null && status !== 'PAUSED'
  const elapsedText = elapsed == null ? null : `${approx ? '~' : ''}${approx ? formatEstimatedMinute(elapsed) : elapsed}′`

  const isFinal = status === 'FINISHED' || status === 'AWARDED'

  return {
    id: `${leagueKey}-${id}`,
    sportKey,
    leagueKey,
    leagueLabel: LEAGUE_LABELS[leagueKey] || leagueKey.toUpperCase(),
    status,
    utcDate: kickoff,
    isLive: live,
    isFinal,
    // Team objects (id/name/crest) so the agenda can star a team and match it
    // against favorites; null for UFC/F1, which have no favoritable "team".
    home: homeTeam?.id ? homeTeam : null,
    away: awayTeam?.id ? awayTeam : null,
    homeScore: (live || isFinal) && hasScore ? homeScore : null,
    awayScore: (live || isFinal) && hasScore ? awayScore : null,
    labelLeft: homeTeam?.shortName || homeTeam?.name || 'TBD',
    labelRight: awayTeam?.shortName || awayTeam?.name || 'TBD',
    imageLeft: homeTeam?.crest || null,
    imageRight: awayTeam?.crest || null,
    scoreText: live && hasScore ? `${homeScore}–${awayScore}` : null,
    statusText: live ? (period || elapsedText) : null,
    // How an overtime game ended (NHL), shown beside the final score.
    resultText: isFinal ? decidedIn ?? null : null,
  }
}

export function adaptUfcFight(fight) {
  const { id, utcDate, status, weightClass, fighter1, fighter2, result } = fight
  const isFinal = status === 'FINISHED'
  const winnerId = isFinal ? result?.winnerId : null
  return {
    id: `ufc-${id}`,
    sportKey: 'ufc',
    leagueKey: 'ufc',
    leagueLabel: 'UFC',
    status,
    utcDate: new Date(utcDate),
    isLive: isLiveStatus(status),
    isFinal,
    home: null,
    away: null,
    homeScore: null,
    awayScore: null,
    // Which side won, for the agenda's winner emphasis (UFC has no score).
    winner: winnerId == null ? null : (winnerId === fighter1?.id ? 'left' : winnerId === fighter2?.id ? 'right' : null),
    resultText: isFinal && result?.method ? result.method : null,
    labelLeft: fighter1?.shortName || fighter1?.name || 'TBD',
    labelRight: fighter2?.shortName || fighter2?.name || 'TBD',
    imageLeft: fighter1?.photo || null,
    imageRight: fighter2?.photo || null,
    scoreText: null,
    statusText: weightClass || null,
  }
}

export function adaptF1Session(entry) {
  const { id, utcDate, status, session: sessionLabel, sessionType, meetingName, location, circuitImage, countryFlag } = entry
  const name = sessionLabel || sessionType || 'Session'
  return {
    id: `f1-${id}`,
    sportKey: 'f1',
    leagueKey: 'f1',
    leagueLabel: 'F1',
    status,
    utcDate: new Date(utcDate),
    isLive: isLiveStatus(status),
    isFinal: status === 'FINISHED',
    home: null,
    away: null,
    homeScore: null,
    awayScore: null,
    labelLeft: meetingName ? `${name} — ${meetingName}` : name,
    labelRight: null,
    imageLeft: circuitImage || countryFlag || null,
    imageRight: null,
    scoreText: null,
    statusText: location || null,
  }
}

export function isUpcomingGame(game) {
  return game.status === 'SCHEDULED' || game.status === 'TIMED'
}

export function byUtcDateAsc(a, b) {
  return a.utcDate - b.utcDate
}

// The single most relevant game for a sport: its first live game, else its
// soonest upcoming one, else null. Shared by the ticker and the tile
// headline so "what counts as relevant" is defined in exactly one place.
export function selectFeatured(games) {
  if (!games || games.length === 0) return null
  const live = games.find(g => g.isLive)
  if (live) return live
  const upcoming = games.filter(isUpcomingGame).sort(byUtcDateAsc)
  return upcoming[0] || null
}

// Local-time labels. Everything the homepage shows is in the viewer's own
// time zone — the backend sends UTC.
export function formatTime(date) {
  return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

function startOfDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate())
}

// Whole local calendar days from `now` to `date` (0 today, 1 tomorrow, -1 yesterday).
export function dayOffset(date, now = new Date()) {
  return Math.round((startOfDay(date) - startOfDay(now)) / 86400000)
}

// "Today 6:00 PM" | "Tomorrow 7:15 PM" | "Sat 6:30 AM"
export function formatWhen(date, now = new Date()) {
  const offset = dayOffset(date, now)
  const day = offset === 0
    ? 'Today'
    : offset === 1
      ? 'Tomorrow'
      : offset === -1
        ? 'Yesterday'
        : date.toLocaleDateString([], { weekday: 'short' })
  return `${day} ${formatTime(date)}`
}

// "Arsenal 2–1 Chelsea" | "Pereira vs Ankalaev" | "Qualifying — Las Vegas GP"
export function pairText(game) {
  if (!game.labelRight) return game.labelLeft || ''
  if (game.scoreText) return `${game.labelLeft} ${game.scoreText} ${game.labelRight}`
  return `${game.labelLeft} vs ${game.labelRight}`
}

// Sport tile line: "Butler vs Marquette · Today 12:00 PM" | "Hawks 54–51 Pistons · Q2 4:12" | "No games today"
export function formatHeadline(game) {
  if (!game) return 'No games today'
  if (game.isLive) return [pairText(game), game.statusText].filter(Boolean).join(' · ')
  return `${pairText(game)} · ${formatWhen(game.utcDate)}`
}
