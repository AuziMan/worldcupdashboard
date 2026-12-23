import BracketMatch from './BracketMatch'

// Which first-round game ("line", 0-7 top to bottom) each seed plays in, per
// the standard NCAA bracket: 1v16, 8v9, 5v12, 4v13, 6v11, 3v14, 7v10, 2v15.
// A team's slot in any later round is its first-round line shifted right by
// the round number, so one known team is enough to place a game — a round
// ESPN has only partly scheduled still lines up under its feeder games.
const SEED_LINE = {
  1: 0, 16: 0, 8: 1, 9: 1, 5: 2, 12: 2, 4: 3, 13: 3,
  6: 4, 11: 4, 3: 5, 14: 5, 7: 6, 10: 6, 2: 7, 15: 7,
}

const REGION_ORDER = ['East', 'West', 'South', 'Midwest']
const REGION_ROUNDS = [
  { stage: 'ROUND_OF_64', label: 'Round of 64', slots: 8 },
  { stage: 'ROUND_OF_32', label: 'Round of 32', slots: 4 },
  { stage: 'SWEET_16', label: 'Sweet 16', slots: 2 },
  { stage: 'ELITE_8', label: 'Elite 8', slots: 1 },
]
const FINAL_ROUNDS = [
  { stage: 'FINAL_FOUR', label: 'Final Four', slots: 2 },
  { stage: 'FINAL', label: 'National Championship', slots: 1 },
]

// Place each game into its fixed slot (index) for a round. Games whose teams
// carry no usable seed, or whose slot is taken, fall into the next free one.
function placeGames(games, roundIdx, slotCount) {
  const slots = Array(slotCount).fill(null)
  const unplaced = []
  for (const game of [...games].sort((a, b) => new Date(a.utcDate) - new Date(b.utcDate))) {
    const seed = [game.homeTeam, game.awayTeam].map(t => t?.seed).find(s => SEED_LINE[s] !== undefined)
    const idx = seed === undefined ? -1 : SEED_LINE[seed] >> roundIdx
    if (idx >= 0 && idx < slotCount && !slots[idx]) slots[idx] = game
    else unplaced.push(game)
  }
  for (const game of unplaced) {
    const free = slots.indexOf(null)
    if (free !== -1) slots[free] = game
  }
  return slots
}

function PlaceholderMatch() {
  return (
    <div className="bm bm--tbd" aria-hidden="true">
      <div className="bm-row"><div className="bm-crest bm-crest--empty" /><span className="bm-name">TBD</span></div>
      <div className="bm-divider" />
      <div className="bm-row"><div className="bm-crest bm-crest--empty" /><span className="bm-name">TBD</span></div>
    </div>
  )
}

function BracketColumns({ rounds, compact, onSelectMatch }) {
  return (
    <div className="bracket-scroll">
      <div className={`bracket${compact ? ' bracket--compact' : ''}`}>
        {rounds.map((round, roundIdx) => {
          const isFirst = roundIdx === 0
          const isLast = roundIdx === rounds.length - 1
          const pairs = []
          for (let i = 0; i < round.slots.length; i += 2) pairs.push(round.slots.slice(i, i + 2))
          return (
            <div
              key={round.stage}
              className={`bracket-round ${isFirst ? 'bracket-round--first' : ''} ${isLast ? 'bracket-round--last' : ''}`}
            >
              <div className="bracket-round-label">
                <span>{String(roundIdx + 1).padStart(2, '0')}</span>
                {round.label}
              </div>
              <div className="bracket-slots">
                {pairs.map((pair, pairIdx) => (
                  <div
                    key={pairIdx}
                    className={`bracket-pair ${!isLast && pair.length === 2 ? 'bracket-pair--connect' : ''}`}
                  >
                    {pair.map((match, i) => (
                      <div key={match?.id ?? `tbd-${pairIdx}-${i}`} className="bracket-slot">
                        {match
                          ? <BracketMatch match={match} onClick={() => onSelectMatch(match)} />
                          : <PlaceholderMatch />}
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

export default function MarchMadnessBracket({ matches, onSelectMatch }) {
  const games = (matches?.matches || []).filter(m => m.stage)
  if (!games.length) {
    return (
      <p className="empty-state">
        The NCAA Tournament bracket appears here once the field is set on Selection Sunday.
      </p>
    )
  }

  const byRegionStage = {}
  const finals = {}
  const firstFour = []
  for (const g of games) {
    if (g.stage === 'FIRST_FOUR') firstFour.push(g)
    else if (g.group) {
      byRegionStage[g.group] = byRegionStage[g.group] || {}
      ;(byRegionStage[g.group][g.stage] ||= []).push(g)
    } else (finals[g.stage] ||= []).push(g)
  }

  const regions = [
    ...REGION_ORDER.filter(r => byRegionStage[r]),
    ...Object.keys(byRegionStage).filter(r => !REGION_ORDER.includes(r)),
  ]
  const fillRounds = (spec, source) =>
    spec.map((round, idx) => ({ ...round, slots: placeGames(source[round.stage] || [], idx, round.slots) }))

  const finalRounds = fillRounds(FINAL_ROUNDS, finals)
  // Final Four pairings differ year to year (which regions meet), so those two
  // games aren't seed-placed: keep them in date order.
  finalRounds[0].slots = [...(finals.FINAL_FOUR || [])]
    .sort((a, b) => new Date(a.utcDate) - new Date(b.utcDate))
    .concat([null, null]).slice(0, 2)

  return (
    <div className="bracket-outer">
      <header className="bracket-view-header">
        <div>
          <span>NCAA Tournament</span>
          <h1>March Madness</h1>
        </div>
        <p>{regions.length} regions · Scroll to explore</p>
      </header>

      {firstFour.length > 0 && (
        <section className="bracket-region">
          <h2 className="bracket-region-title">First Four</h2>
          <div className="bracket-first-four">
            {firstFour
              .sort((a, b) => new Date(a.utcDate) - new Date(b.utcDate))
              .map(m => (
                <div key={m.id} className="bracket-first-four-game">
                  <span className="bracket-first-four-region">{m.group}</span>
                  <BracketMatch match={m} onClick={() => onSelectMatch(m)} />
                </div>
              ))}
          </div>
        </section>
      )}

      {regions.map(region => (
        <section key={region} className="bracket-region">
          <h2 className="bracket-region-title">{region} Region</h2>
          <BracketColumns rounds={fillRounds(REGION_ROUNDS, byRegionStage[region])} onSelectMatch={onSelectMatch} />
        </section>
      ))}

      <section className="bracket-region">
        <h2 className="bracket-region-title">Final Four</h2>
        <BracketColumns rounds={finalRounds} compact onSelectMatch={onSelectMatch} />
      </section>
    </div>
  )
}
