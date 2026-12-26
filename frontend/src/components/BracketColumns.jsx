import BracketMatch from './BracketMatch'

// One bracket's round columns. `rounds` is [{stage, label, hint?, bye?, slots:
// [match|null]}] — a null slot renders a TBD placeholder, `hint` is a short
// plain-English caption under the round name, and `bye` ({team, seed}) renders
// a card for a team that skips the round. Slots are paired two-by-two with
// connector lines unless `plain` (the NFL re-seeds each round, so which game
// feeds which isn't fixed and lines would mislead). `unlinked: true` on a round
// drops just the lines from that round to the next. `renderMatch` replaces the
// default card (two-legged ties need their own).
function PlaceholderMatch({ hint }) {
  return (
    <div className="bm bm--tbd" aria-hidden="true">
      <div className="bm-row"><div className="bm-crest bm-crest--empty" /><span className="bm-name">TBD</span></div>
      <div className="bm-divider" />
      <div className="bm-row"><div className="bm-crest bm-crest--empty" /><span className="bm-name">TBD</span></div>
      {hint && <div className="bm-kickoff">{hint}</div>}
    </div>
  )
}

function ByeCard({ team, seed }) {
  return (
    <div className="bm bm--bye">
      <div className="bm-row">
        {team?.crest ? <img className="bm-crest" src={team.crest} alt="" /> : <div className="bm-crest bm-crest--empty" />}
        {seed != null && <span className="bm-seed">{seed}</span>}
        <span className="bm-name">{team?.shortName || team?.name}</span>
      </div>
      <div className="bm-kickoff">Bye — skips this round</div>
    </div>
  )
}

export default function BracketColumns({ rounds, compact, plain, renderMatch, onSelectMatch }) {
  return (
    <div className="bracket-scroll">
      <div className={`bracket${compact ? ' bracket--compact' : ''}${plain ? ' bracket--plain' : ''}`}>
        {rounds.map((round, roundIdx) => {
          const isFirst = roundIdx === 0
          const isLast = roundIdx === rounds.length - 1
          const pairs = []
          for (let i = 0; i < round.slots.length; i += 2) pairs.push(round.slots.slice(i, i + 2))
          return (
            <div
              key={round.stage}
              className={`bracket-round ${isFirst ? 'bracket-round--first' : ''} ${isLast ? 'bracket-round--last' : ''} ${round.unlinked ? 'bracket-round--unlinked' : ''}`}
            >
              <div className="bracket-round-label">
                <span>{String(roundIdx + 1).padStart(2, '0')}</span>
                <div className="bracket-round-title">
                  {round.label}
                  {round.hint && <small>{round.hint}</small>}
                </div>
              </div>
              <div className="bracket-slots">
                {round.bye && (
                  <div className="bracket-pair">
                    <div className="bracket-slot"><ByeCard team={round.bye.team} seed={round.bye.seed} /></div>
                  </div>
                )}
                {pairs.map((pair, pairIdx) => (
                  <div
                    key={pairIdx}
                    className={`bracket-pair ${!plain && !round.unlinked && !isLast && pair.length === 2 ? 'bracket-pair--connect' : ''}`}
                  >
                    {pair.map((match, i) => (
                      <div key={match?.id ?? `tbd-${pairIdx}-${i}`} className="bracket-slot">
                        {match && renderMatch ? renderMatch(match) : match
                          ? <BracketMatch match={match} onClick={match.projected ? undefined : () => onSelectMatch(match)} />
                          : <PlaceholderMatch hint={round.placeholderHint} />}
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

