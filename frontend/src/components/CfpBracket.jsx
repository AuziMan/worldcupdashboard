import { useMemo } from 'react'
import BracketColumns from './BracketColumns'
import BracketMatch from './BracketMatch'
import { buildCfpRounds, isTbdGame } from '@/lib/cfpBracket'

// The college football (ncaaf) Bracket tab: the 12-team College Football
// Playoff. App.jsx only offers the tab while hasCfpBracket() is true.
export default function CfpBracket({ matches, onSelectMatch }) {
  const rounds = useMemo(() => buildCfpRounds(matches), [matches])

  return (
    <div className="bracket-outer">
      <header className="bracket-view-header">
        <div>
          <span>College Football Playoff</span>
          <h1>Playoff bracket</h1>
        </div>
        <p>Winners move right · Scroll to explore</p>
      </header>
      <p className="bracket-legend">
        The number next to a team is its <strong>seed</strong> — its ranking in the playoff field (1 is best).
        It can differ from the team’s AP Top 25 rank shown on other tabs.
      </p>

      <section className="bracket-region bracket-region--cfp">
        <BracketColumns
          rounds={rounds}
          // A game with no teams yet has no details to open.
          renderMatch={match => (
            <BracketMatch match={match} onClick={isTbdGame(match) ? undefined : () => onSelectMatch(match)} />
          )}
        />
      </section>

      <section className="playoff-explainer">
        <h2>How the College Football Playoff works</h2>
        <ol>
          <li>Twelve teams make it, chosen and ranked 1 to 12 by a selection committee.</li>
          <li>Seeds 1–4 skip the first round (a “bye”). Seeds 5–8 host seeds 9–12 at their own stadiums.</li>
          <li>It’s one game per round — win and you move on, lose and your season is over.</li>
          <li>The quarterfinals and semifinals are played at six famous bowl games, and the last two teams meet for the national title.</li>
        </ol>
      </section>
    </div>
  )
}
