import { useMemo } from 'react'
import NflPlayoffBracket from './NflPlayoffBracket'
import NflPlayoffRace from './NflPlayoffRace'
import { buildPicture } from '@/lib/nflPlayoffPicture'
import { useNflClinch } from '@/hooks/useNflClinch'

// The NFL tab for everything postseason: the bracket first (projected from
// today's standings until real games exist) as the at-a-glance view, then a
// "More to know" section — how the playoffs work and, until they start, who's
// safe / still alive / out and exactly what each live team needs.
export default function NflPlayoffs({ matches, standings, onSelectMatch }) {
  const games = matches?.matches
  const { analysis, computing } = useNflClinch(standings, games)
  const picture = useMemo(() => buildPicture(standings, games, analysis), [standings, games, analysis])
  const playoffsStarted = Boolean(games?.some(m => m.stage))

  return (
    <div className="bracket-outer nfl-playoffs">
      <NflPlayoffBracket matches={matches} picture={picture} onSelectMatch={onSelectMatch} />

      <section className="more-to-know">
        <header className="more-to-know-header">
          <span>Want the details?</span>
          <h2>More to know</h2>
        </header>

        <section className="playoff-explainer">
          <h2>How the NFL playoffs work</h2>
          <ol>
            <li>Seven teams from each conference (AFC and NFC) make the playoffs — the 4 division winners plus the 3 best of the rest.</li>
            <li>Teams are ranked 1 to 7 (their <strong>seed</strong>). Only the #1 seed skips the first round (a “bye”).</li>
            <li>It’s one game per round — win and you move on, lose and your season is over. The better seed hosts the game.</li>
            <li>The AFC champion and NFC champion meet in the Super Bowl.</li>
          </ol>
        </section>

        {!playoffsStarted && <NflPlayoffRace picture={picture} computing={computing} hasAnalysis={Boolean(analysis)} />}
      </section>
    </div>
  )
}
