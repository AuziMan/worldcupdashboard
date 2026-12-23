import { analyzeConference } from './nflClinch'

const UNPLAYED = ['SCHEDULED', 'TIMED', 'IN_PLAY', 'PAUSED']
const WILD_CARDS = 3

function conferenceOf(groupName = '') {
  if (/american/i.test(groupName) || /\bAFC\b/.test(groupName)) return 'AFC'
  if (/national/i.test(groupName) || /\bNFC\b/.test(groupName)) return 'NFC'
  return null
}

// Standings + the remaining schedule -> { AFC: {mode, relevantGames, teams: {id: result}}, NFC: ... }.
// Returns null when the data can't support the math (no division info, or no
// standings yet) so callers fall back to ESPN's own statuses.
export function analyzeNflPlayoffs(standings, matches) {
  const groups = (standings?.standings || []).filter(g => conferenceOf(g.group))
  if (!groups.length || groups.some(g => g.table.some(r => !r.division))) return null

  const remaining = (matches || [])
    .filter(m => !m.stage && UNPLAYED.includes(m.status) && m.homeTeam?.id && m.awayTeam?.id)
    .map(m => ({ id: m.id, home: m.homeTeam.id, away: m.awayTeam.id }))

  const out = {}
  for (const group of groups) {
    const ids = new Set(group.table.map(r => r.team.id))
    const teams = group.table.map(r => ({
      id: r.team.id,
      division: r.division,
      units: 2 * r.won + (r.draw || 0),
      eliminated: /eliminat/i.test(r.clincherLabel || ''),
    }))
    const games = remaining
      .filter(g => ids.has(g.home) || ids.has(g.away))
      .map(g => ({ id: g.id, home: ids.has(g.home) ? g.home : null, away: ids.has(g.away) ? g.away : null }))
    const result = analyzeConference({ teams, games, wildCards: WILD_CARDS })
    out[conferenceOf(group.group)] = {
      mode: result.mode,
      relevantGames: result.relevantGames,
      teams: Object.fromEntries(result.teams),
    }
  }
  return out
}
