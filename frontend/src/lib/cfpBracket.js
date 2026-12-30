// College Football Playoff bracket logic (pure, no React).
//
// 12 teams, seeds 1-12, and — unlike the NFL — no re-seeding: the path is fixed
// once the field is set. Seeds 1-4 skip the first round. Each "line" below is
// one quarterfinal and the first-round game feeding it, top to bottom, so lines
// 0/1 meet in one semifinal and 2/3 in the other.
const SEED_LINE = {
  1: 0, 8: 0, 9: 0,
  4: 1, 5: 1, 12: 1,
  3: 2, 6: 2, 11: 2,
  2: 3, 7: 3, 10: 3,
}

const FIRST_ROUND_GAMES = 4

// `shift` turns a team's line into its slot in that round.
const ROUNDS = [
  // Each first-round game feeds one quarterfinal, not a pair of them.
  { stage: 'CFP_FIRST_ROUND', label: 'First Round', hint: 'Round 1 · seeds 5–12, at the better seed’s stadium', slots: 4, shift: 0, unlinked: true },
  { stage: 'CFP_QUARTERFINAL', label: 'Quarterfinals', hint: 'Round 2 · seeds 1–4 join here', slots: 4, shift: 0 },
  { stage: 'CFP_SEMIFINAL', label: 'Semifinals', hint: 'Round 3 · four teams left', slots: 2, shift: 1 },
  { stage: 'CFP_CHAMPIONSHIP', label: 'National Championship', hint: 'Round 4 · the winner takes the title', slots: 1, shift: 2 },
]

const byDate = (a, b) => new Date(a.utcDate) - new Date(b.utcDate)
const cfpGames = matches => (matches?.matches || []).filter(m => m.stage?.startsWith('CFP_'))

// ESPN pre-lists later rounds with negative-id "TBD" teams.
const isRealTeam = team => team?.id != null && !String(team.id).startsWith('-')
export const isTbdGame = match => !isRealTeam(match.homeTeam) && !isRealTeam(match.awayTeam)

// The bracket needs a known field (not just pre-listed TBD games), and goes
// away once the title is decided and first-round games start dropping out of
// the ±45-day match window — otherwise it would slowly empty out.
export function hasCfpBracket(matches) {
  const games = cfpGames(matches)
  if (!games.some(g => !isTbdGame(g))) return false
  const decided = games.some(g => g.stage === 'CFP_CHAMPIONSHIP' && g.status === 'FINISHED')
  return !decided || games.filter(g => g.stage === 'CFP_FIRST_ROUND').length >= FIRST_ROUND_GAMES
}

const shortDate = game => new Date(game.utcDate).toLocaleDateString([], { month: 'short', day: 'numeric' })

function placeRound({ shift, ...round }, games) {
  const slots = Array(round.slots).fill(null)
  const unplaced = []
  for (const game of [...games].sort(byDate)) {
    const seed = [game.homeTeam, game.awayTeam].map(t => t?.seed).find(s => SEED_LINE[s] !== undefined)
    const idx = seed === undefined ? -1 : SEED_LINE[seed] >> shift
    if (idx >= 0 && !slots[idx]) slots[idx] = game
    else unplaced.push(game)
  }

  // A game with no known team can only be placed by elimination. With two or
  // more left (both semifinals, before the quarterfinals are played) we don't
  // know which bowl hosts which half, so say when they are instead of guessing.
  const open = slots.filter(s => !s).length
  let placeholderHint
  if (unplaced.length && unplaced.every(isTbdGame) && open > 1) {
    placeholderHint = [...new Set(unplaced.map(g => [g.bowl, shortDate(g)].filter(Boolean).join(', ')))].join(' or ')
  } else {
    for (const game of unplaced) {
      const free = slots.indexOf(null)
      if (free !== -1) slots[free] = game
    }
  }
  return { ...round, slots, placeholderHint }
}

export function buildCfpRounds(matches) {
  const games = cfpGames(matches)
  return ROUNDS.map(round => placeRound(round, games.filter(g => g.stage === round.stage)))
}
