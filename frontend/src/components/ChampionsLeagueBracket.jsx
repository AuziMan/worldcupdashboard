/* eslint-disable react/prop-types */
import { useSpoilers } from '@/providers/SpoilerProvider'
import { getTeamColor } from '@/lib/teamColors'
import { buildBracket, tieScore } from '@/lib/uclBracket'
import BracketColumns from './BracketColumns'

const ROUND_INFO = {
  LAST_16: { label: 'Round of 16', hint: 'The top 8 join the 8 play-off winners' },
  QUARTER_FINALS: { label: 'Quarterfinals', hint: '8 teams left' },
  SEMI_FINALS: { label: 'Semifinals', hint: '4 teams left' },
  FINAL: { label: 'Final', hint: 'One game for the title' },
}

function TeamRow({ team, side, score, legCount }) {
  return (
    <div className={`bm-row ${score.winner === side ? 'bm-row--winner' : ''}`}>
      {team?.crest ? <img className="bm-crest" src={team.crest} alt="" /> : <div className="bm-crest bm-crest--empty" />}
      <span className="bm-name">{team?.shortName || team?.name || 'TBD'}</span>
      {legCount > 1 && score.perLeg.map((leg, i) => (
        <span key={i} className="tie-leg-score">{leg?.[side] ?? '–'}</span>
      ))}
      {score.penalties && <span className="tie-pens">({score.penalties[side]})</span>}
      <span className="bm-score">{score.total?.[side] ?? ''}</span>
    </div>
  )
}

function legLabel(leg, legCount) {
  if (leg.status === 'IN_PLAY' || leg.status === 'LIVE' || leg.status === 'PAUSED') return 'Live'
  if (leg.status === 'POSTPONED') return 'Postponed'
  const kickoff = new Date(leg.utcDate)
  const date = kickoff.toLocaleDateString([], { month: 'short', day: 'numeric' })
  if (legCount > 1) return date
  // A lone final has room for its start time.
  return leg.status === 'FINISHED' ? date : `${date} · ${kickoff.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
}

// Two teams, each leg's goals and the aggregate. Every leg is its own game,
// so each gets its own button into the match details.
function TieCard({ tie, onSelectMatch }) {
  const { isScoreHidden, revealMatch } = useSpoilers()
  const hidden = tie.legs.filter(isScoreHidden)
  const score = tieScore(tie, tie.legs.filter(leg => !hidden.includes(leg)))
  const colors = { '--home-color': getTeamColor(tie.homeTeam), '--away-color': getTeamColor(tie.awayTeam) }

  return (
    <div className={`bm bm--tie ${tie.isLive ? 'bm--live' : ''}`} style={colors}>
      {tie.isLive && <div className="bm-live-badge">LIVE</div>}
      <TeamRow team={tie.homeTeam} side="home" score={score} legCount={tie.legCount} />
      <div className="bm-divider" />
      <TeamRow team={tie.awayTeam} side="away" score={score} legCount={tie.legCount} />
      {hidden.length > 0 && (
        <button className="bm-spoiler-reveal" onClick={() => hidden.forEach(leg => revealMatch(leg.id))}>
          Reveal score
        </button>
      )}
      <div className="tie-legs">
        {tie.legs.map((leg, i) => {
          const name = tie.legCount > 1 ? `Leg ${leg.matchday ?? i + 1}` : 'Final'
          return (
            <button
              key={leg.id}
              className="tie-leg"
              onClick={() => onSelectMatch(leg)}
              aria-label={`${name}, ${leg.homeTeam?.name || 'TBD'} versus ${leg.awayTeam?.name || 'TBD'}. Open match details.`}
            >
              {tie.legCount > 1 && <strong>{name}</strong>} {legLabel(leg, tie.legCount)}
            </button>
          )
        })}
      </div>
    </div>
  )
}

export default function ChampionsLeagueBracket({ matches, onSelectMatch }) {
  const { playoffs, rounds } = buildBracket(matches?.matches || [])
  const renderTie = tie => <TieCard tie={tie} onSelectMatch={onSelectMatch} />

  return (
    <div className="bracket-outer">
      <header className="bracket-view-header">
        <div>
          <span>Champions League</span>
          <h1>Knockout bracket</h1>
        </div>
        <p>Scroll to explore</p>
      </header>

      <p className="bracket-legend">
        Every round before the final is played over <strong>two legs</strong>, one at each team&rsquo;s stadium. The small
        numbers are goals in each leg and the large number is the total, which decides who goes through. A number in
        brackets is a penalty shootout.
      </p>

      {playoffs.length > 0 && (
        <section className="bracket-region">
          <h2 className="bracket-region-title">Knockout play-offs</h2>
          <p className="bracket-legend">Teams that finished 9th to 24th play for the last eight places in the round of 16.</p>
          <div className="bracket-first-four">
            {playoffs.map(tie => <div key={tie.id}>{renderTie(tie)}</div>)}
          </div>
        </section>
      )}

      <section className="bracket-region">
        <h2 className="bracket-region-title">Round of 16 to the final</h2>
        <BracketColumns
          rounds={rounds.map(round => ({ ...round, ...ROUND_INFO[round.stage] }))}
          renderMatch={renderTie}
          onSelectMatch={onSelectMatch}
        />
      </section>
    </div>
  )
}
