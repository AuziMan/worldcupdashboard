import BracketColumns from './BracketColumns'
import { PLAYOFF_SEEDS } from '@/lib/nflPlayoffPicture'

const CONFERENCES = ['AFC', 'NFC']
const CONFERENCE_ROUNDS = [
  { stage: 'WILD_CARD', label: 'Wild Card Round', hint: 'Round 1 · #2 hosts #7, #3 hosts #6, #4 hosts #5', slots: 3 },
  { stage: 'DIVISIONAL', label: 'Divisional Round', hint: 'Round 2 · best seed left plays the worst seed left', slots: 2, placeholderHint: 'Winners move on' },
  { stage: 'CONFERENCE', label: 'Conference Championship', hint: 'Round 3 · the winner goes to the Super Bowl', slots: 1, placeholderHint: 'Winner moves on' },
]
const SUPER_BOWL_ROUND = {
  stage: 'SUPER_BOWL', label: 'Super Bowl', hint: 'Round 4 · the two conference winners meet', slots: 1,
}

const byDate = (a, b) => new Date(a.utcDate) - new Date(b.utcDate)
const bestSeed = game =>
  Math.min(...[game.homeTeam?.seed, game.awayTeam?.seed].filter(s => s != null), 99)

// The NFL re-seeds every round, so a game's slot isn't fixed by its feeders
// the way a March Madness slot is. Order by the better seed instead: wild-card
// hosts are seeds 2/3/4, and the divisional game with the 1 seed sits on top
// (the 1 seed plays the lowest remaining seed). Games with no seeds known fall
// back to kickoff order.
function placeGames(games, slotCount) {
  const slots = [...games].sort((a, b) => bestSeed(a) - bestSeed(b) || byDate(a, b)).slice(0, slotCount)
  return slots.concat(Array(slotCount - slots.length).fill(null))
}

// Wild Card matchups are fixed by seed (2v7, 3v6, 4v5), so before the real
// games exist we can show them from the current standings — flagged
// `projected` so the card says it's "if the season ended today".
function projectedWildCard(conference, picture) {
  const seeded = (picture?.[conference]?.rows || []).slice(0, PLAYOFF_SEEDS)
  if (seeded.length < PLAYOFF_SEEDS || seeded.some(r => r.eliminated)) return []
  return [[2, 7], [3, 6], [4, 5]].map(([host, visitor]) => ({
    id: `proj-${conference}-${host}v${visitor}`,
    projected: true,
    stage: 'WILD_CARD',
    group: conference,
    status: 'SCHEDULED',
    utcDate: null,
    homeTeam: { ...seeded[host - 1].team, seed: host },
    awayTeam: { ...seeded[visitor - 1].team, seed: visitor },
  }))
}

function conferenceRounds(conference, realByStage, picture) {
  const seeded = picture?.[conference]?.rows || []
  return CONFERENCE_ROUNDS.map(round => {
    let games = realByStage[round.stage] || []
    if (round.stage === 'WILD_CARD' && !games.length) games = projectedWildCard(conference, picture)
    return {
      ...round,
      slots: placeGames(games, round.slots),
      bye: round.stage === 'WILD_CARD' && seeded[0] && !seeded[0].eliminated
        ? { team: seeded[0].team, seed: 1 }
        : undefined,
    }
  })
}

export default function NflPlayoffBracket({ matches, picture, onSelectMatch }) {
  const games = (matches?.matches || []).filter(m => m.stage)
  const hasPicture = Object.keys(picture || {}).length > 0
  if (!games.length && !hasPicture) {
    return (
      <p className="empty-state">
        The NFL playoff bracket appears here once the postseason matchups are set.
      </p>
    )
  }

  const byConference = {}
  const superBowl = []
  for (const g of games) {
    if (g.stage === 'SUPER_BOWL') superBowl.push(g)
    else if (g.group) {
      byConference[g.group] ||= {}
      ;(byConference[g.group][g.stage] ||= []).push(g)
    }
  }

  return (
    <>
      <header className="bracket-view-header">
        <div>
          <span>{games.length ? 'NFL Postseason' : 'If the season ended today'}</span>
          <h1>Playoff bracket</h1>
        </div>
        <p>Winners move right · Scroll to explore</p>
      </header>
      <p className="bracket-legend">
        The number next to a team is its <strong>seed</strong> — its ranking in its conference (1 is best).
        {!games.length && ' Matchups below are projected from today’s standings and can change each week.'}
      </p>

      {CONFERENCES.map(conference => (
        <section key={conference} className="bracket-region">
          <h2 className="bracket-region-title">{conference === 'AFC' ? 'American Football Conference (AFC)' : 'National Football Conference (NFC)'}</h2>
          <BracketColumns
            rounds={conferenceRounds(conference, byConference[conference] || {}, picture)}
            plain
            onSelectMatch={onSelectMatch}
          />
        </section>
      ))}

      <section className="bracket-region">
        <h2 className="bracket-region-title">Super Bowl</h2>
        <BracketColumns
          rounds={[{ ...SUPER_BOWL_ROUND, slots: placeGames(superBowl, 1), placeholderHint: 'AFC champion vs NFC champion' }]}
          compact
          plain
          onSelectMatch={onSelectMatch}
        />
      </section>
    </>
  )
}
