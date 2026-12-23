// Turns NFL standings + the remaining schedule into a plain-English playoff
// picture. Deliberately conservative: "safe" and "out" come from ESPN's own
// official statuses (standings rows' `clincherLabel`) and/or lib/nflClinch.js's
// exhaustive scenario math, which evaluates every tie both ways and so never
// claims anything a tiebreaker could undo (undecided stays undecided). The
// remaining "games ahead/behind" lines are simple arithmetic on records.

export const PLAYOFF_SEEDS = 7 // per conference: 4 division winners + 3 wild cards

const UNPLAYED = ['SCHEDULED', 'TIMED', 'IN_PLAY', 'PAUSED']

export function conferenceKey(groupName = '') {
  if (/american/i.test(groupName) || /\bAFC\b/.test(groupName)) return 'AFC'
  if (/national/i.test(groupName) || /\bNFC\b/.test(groupName)) return 'NFC'
  return null
}

// "1 game" / "2 games" / "half a game" / "1½ games"
function games(n) {
  const whole = Math.floor(n)
  const half = n - whole === 0.5
  if (!whole && half) return 'half a game'
  const text = `${whole}${half ? '½' : ''}`
  return `${text} ${n === 1 ? 'game' : 'games'}`
}

// How many games `a` is ahead of `b` in the standings (negative = behind).
// Ties count half a win and half a loss each, so they cancel out.
function gamesAhead(a, b) {
  return (a.won - a.lost - (b.won - b.lost)) / 2
}

export function recordText(row) {
  return `${row.won}-${row.lost}${row.ties ? `-${row.ties}` : ''}`
}

function isEliminated(clincherLabel) {
  return /eliminat/i.test(clincherLabel || '')
}

function remainingGamesByTeam(matches) {
  const byTeam = new Map()
  const unplayed = (matches || [])
    .filter(m => !m.stage && UNPLAYED.includes(m.status))
    .sort((a, b) => new Date(a.utcDate) - new Date(b.utcDate))
  for (const m of unplayed) {
    for (const [side, opp, home] of [['homeTeam', 'awayTeam', true], ['awayTeam', 'homeTeam', false]]) {
      const id = m[side]?.id
      if (!id) continue
      if (!byTeam.has(id)) byTeam.set(id, [])
      byTeam.get(id).push({ match: m, opponent: m[opp], home })
    }
  }
  return byTeam
}

function shortDate(match) {
  return new Date(match.utcDate).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })
}

// "They play each other on Fri, Dec 25 and Sat, Jan 9." — a head-to-head
// game is a two-game swing (one team's win is the other's loss), so it's the
// most useful thing to tell someone chasing (or being chased by) that team.
function headToHead(row, rival) {
  if (!rival) return ''
  const dates = row.remaining.filter(g => g.opponent?.id === rival.team.id).map(g => shortDate(g.match))
  if (!dates.length) return ''
  return ` They play each other on ${dates.join(' and ')} — the biggest ${dates.length === 1 ? 'game' : 'games'} for this spot.`
}

function describe(row, conf) {
  const { inPlayoffs, locked, seed, eliminated } = row
  const firstOut = conf.firstOut
  const lastIn = conf.lastIn
  if (eliminated) return 'Out of the playoffs this year.'
  if (inPlayoffs && locked) {
    return seed === 1
      ? 'Playoff spot secured, and holds the #1 seed — the only seed that skips the first round.'
      : 'Playoff spot secured. Still playing for a higher seed.'
  }
  if (inPlayoffs) {
    if (!firstOut) return 'In the playoffs right now.'
    const lead = gamesAhead(row, firstOut)
    const facing = headToHead(row, firstOut)
    if (lead < 0) {
      // A division leader is seeded above better-record wild-card teams, so it
      // can be "in" on a worse record. Say so rather than claim it's ahead.
      return `In right now as a division leader, even though ${firstOut.team.shortName} (first team out) has the better record. Needs to keep winning its division.${facing}`
    }
    if (lead > 0) return `In right now — ${games(lead)} ahead of ${firstOut.team.shortName}, the first team out.${facing}`
    return `In right now — same record as ${firstOut.team.shortName}, the first team out, but ahead on tiebreakers.${facing}`
  }
  if (!lastIn) return 'Still in the race.'
  const behind = gamesAhead(lastIn, row)
  const lead = behind > 0
    ? `Out right now — ${games(behind)} behind ${lastIn.team.shortName}, the last team in.`
    : `Out right now — same record as ${lastIn.team.shortName}, the last team in, but behind on tiebreakers.`
  return `${lead} Needs to gain ground on them.${headToHead(row, lastIn)}`
}

// Half-win units (win = 2, tie = 1) as words: 5 -> "2 wins and a tie", 1 -> "a tie",
// 4 -> "2 wins". Used with "at least" so thresholds read naturally.
function winsAndTies(units) {
  const wins = Math.floor(units / 2)
  const tie = units % 2 === 1
  const w = wins ? `${wins} win${wins === 1 ? '' : 's'}` : ''
  return [w, tie ? 'a tie' : ''].filter(Boolean).join(' and ')
}

// The exact-scenario results (lib/nflClinch.js) as plain sentences about what
// one still-alive team needs. Every claim is "no matter what anyone else does"
// or "otherwise they're out" — nothing that depends on guessing tiebreakers.
function needLines(row) {
  const e = row.need
  if (!e) return []
  const games = e.maxUnits / 2
  const label = id => {
    const g = row.remaining.find(r => r.match.id === id)
    return g ? `${g.home ? 'vs' : 'at'} ${g.opponent?.shortName ?? 'TBD'} (${shortDate(g.match)})` : null
  }
  const lines = []
  if (e.mustWin.length) {
    lines.push({ kind: 'must', text: `Must win: ${e.mustWin.map(label).filter(Boolean).join(' and ')}. Anything less ends its playoff hopes.` })
  }
  if (e.minUnits > 0) {
    lines.push({ kind: 'min', text: `Needs at least ${winsAndTies(e.minUnits)} in its last ${games} game${games === 1 ? '' : 's'} just to stay alive.` })
  }
  if (e.winAndIn.length) {
    lines.push({ kind: 'clinch', text: `A win ${e.winAndIn.map(label).filter(Boolean).join(' or a win ')} clinches a spot all by itself.` })
  }
  if (e.guaranteedFromUnits != null) {
    const all = e.guaranteedFromUnits >= e.maxUnits
    lines.push({
      kind: 'safe',
      text: all
        ? `Wins all ${games} of its last games and a spot is guaranteed, whatever anyone else does.`
        : `Gets at least ${winsAndTies(e.guaranteedFromUnits)} in its last ${games} game${games === 1 ? '' : 's'} and a spot is guaranteed, whatever anyone else does.`,
    })
  } else {
    lines.push({ kind: 'help', text: 'Even winning every remaining game is not a guarantee — it also needs help from other results or tiebreakers.' })
  }
  return lines
}

// → { AFC: {...}, NFC: {...} } or {} if standings aren't loaded.
// `analysis` (optional) is analyzeNflPlayoffs()'s output; without it, status
// comes from ESPN's official labels alone.
export function buildPicture(standings, matches, analysis) {
  const remaining = remainingGamesByTeam(matches)
  const picture = {}
  for (const group of standings?.standings || []) {
    const key = conferenceKey(group.group)
    if (!key) continue

    const exact = analysis?.[key]?.teams || {}
    const rows = group.table
      .map(r => {
        const espnOut = isEliminated(r.clincherLabel)
        const espnIn = Boolean(r.clincher) && !espnOut
        const e = exact[r.team.id]
        const status = espnOut || e?.status === 'eliminated' ? 'eliminated'
          : espnIn || e?.status === 'clinched' ? 'clinched'
          : 'alive'
        return {
          team: r.team,
          seed: r.position,
          won: r.won,
          lost: r.lost,
          ties: r.draw || 0,
          clincherLabel: r.clincherLabel || null,
          status,
          // kept for older callers
          eliminated: status === 'eliminated',
          locked: status === 'clinched',
          // "ESPN" when ESPN said so, otherwise our own exact math
          statusSource: espnOut || espnIn ? 'espn' : e ? 'math' : null,
          need: status === 'alive' && e?.status === 'alive' ? e : null,
          remaining: remaining.get(r.team.id) || [],
        }
      })
      .sort((a, b) => a.seed - b.seed)

    rows.forEach((r, i) => { r.inPlayoffs = i < PLAYOFF_SEEDS && !r.eliminated })
    const conf = { rows, lastIn: rows[PLAYOFF_SEEDS - 1], firstOut: rows[PLAYOFF_SEEDS] }
    rows.forEach(r => { r.note = describe(r, conf); r.needLines = needLines(r) })

    // A game matters if both teams are still alive in this conference and at
    // least one of them still has something to play for (a spot, or — for a
    // locked-in team — a better seed, e.g. a bye).
    const alive = new Set(rows.filter(r => !r.eliminated).map(r => r.team.id))
    const contested = new Set(rows.filter(r => !r.eliminated && !r.locked).map(r => r.team.id))
    const seen = new Set()
    const keyGames = []
    for (const r of rows) {
      if (!alive.has(r.team.id)) continue
      for (const g of r.remaining) {
        if (seen.has(g.match.id) || !alive.has(g.opponent?.id)) continue
        if (!contested.has(r.team.id) && !contested.has(g.opponent.id)) continue
        seen.add(g.match.id)
        keyGames.push(g.match)
      }
    }
    keyGames.sort((a, b) => new Date(a.utcDate) - new Date(b.utcDate))

    picture[key] = {
      rows,
      mode: analysis?.[key]?.mode ?? null,
      safe: rows.filter(r => r.status === 'clinched'),
      alive: rows.filter(r => r.status === 'alive'),
      out: rows.filter(r => r.status === 'eliminated'),
      playoffTeams: rows.slice(0, PLAYOFF_SEEDS).filter(r => !r.eliminated),
      fighting: rows.filter(r => !r.inPlayoffs && !r.eliminated),
      keyGames,
    }
  }
  return picture
}

// Worth showing the Playoffs page: ESPN has reported a clinch/elimination, or
// the season is far enough along (12+ games played) for a playoff race.
export function hasPlayoffStatus(standings) {
  return (standings?.standings || []).some(g =>
    g.table.some(r => r.clincher || r.won + r.lost + (r.draw || 0) >= 12))
}
