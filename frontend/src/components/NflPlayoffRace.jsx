import { recordText } from '@/lib/nflPlayoffPicture'

const CONFERENCE_NAMES = { AFC: 'American Football Conference (AFC)', NFC: 'National Football Conference (NFC)' }

function gameDate(match) {
  return new Date(match.utcDate).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })
}

function statusChip(row) {
  if (row.status === 'eliminated') return { text: 'Out', tone: 'out' }
  if (row.status === 'clinched') return { text: row.clincherLabel && row.statusSource === 'espn' ? row.clincherLabel : 'Safe — spot guaranteed', tone: 'locked' }
  return row.inPlayoffs ? { text: 'In right now', tone: 'in' } : { text: 'Out right now', tone: 'fighting' }
}

function TeamRow({ row }) {
  const chip = statusChip(row)
  const left = row.remaining.length
  return (
    <li className="race-row">
      <div className="race-row-main">
        <span className="race-seed" title={row.inPlayoffs ? 'Seed (ranking in the conference)' : 'Not in the top 7'}>
          {row.inPlayoffs ? row.seed : '–'}
        </span>
        {row.team.crest && <img className="race-crest" src={row.team.crest} alt="" />}
        <span className="race-name">{row.team.shortName || row.team.name}</span>
        <span className="race-record">{recordText(row)}</span>
        <span className={`race-chip race-chip--${chip.tone}`}>{chip.text}</span>
      </div>
      <p className="race-note">{row.note}</p>
      {row.needLines.length > 0 && (
        <ul className="race-needs">
          {row.needLines.map(line => (
            <li key={line.kind} className={`race-need race-need--${line.kind}`}>{line.text}</li>
          ))}
        </ul>
      )}
      <p className="race-left">
        {left ? `${left} game${left === 1 ? '' : 's'} left: ` : 'No games left. '}
        {row.remaining.map(g => `${g.home ? 'vs' : 'at'} ${g.opponent?.shortName ?? 'TBD'} (${gameDate(g.match)})`).join(' · ')}
      </p>
    </li>
  )
}

function KeyGames({ games, rowsByTeamId }) {
  if (!games.length) return null
  const seedOf = team => rowsByTeamId.get(team?.id)?.seed
  return (
    <div className="race-group">
      <h3>Games that matter most</h3>
      <p className="race-help">Both teams are still alive, and at least one is still playing for a spot or a better seed (like the #1 seed’s first-round bye). One team’s win is the other’s setback.</p>
      <ul className="race-games">
        {games.map(m => (
          <li key={m.id}>
            <strong>{gameDate(m)}</strong>
            <span>
              {m.awayTeam?.shortName} <em>(#{seedOf(m.awayTeam)})</em> at {m.homeTeam?.shortName} <em>(#{seedOf(m.homeTeam)})</em>
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function mathNote(conf, computing, hasAnalysis) {
  if (computing && !hasAnalysis) return 'Working out every possible outcome…'
  if (conf.mode === 'ties') return 'Worked out by trying every possible result of the remaining games, including ties.'
  if (conf.mode === 'noTies') return 'Worked out by trying every possible result of the remaining games (assuming none end in a tie).'
  if (hasAnalysis) return 'Too many games are left to work out every scenario yet — the detailed “what it takes” lines appear as the season closes. Safe/Out labels shown are ESPN’s official ones.'
  return 'Safe/Out labels shown are ESPN’s official ones.'
}

export default function NflPlayoffRace({ picture, computing, hasAnalysis }) {
  const conferences = ['AFC', 'NFC'].filter(c => picture[c])
  if (!conferences.length) return null
  return (
    <section className="playoff-race">
      <h2 className="playoff-race-title">The playoff race</h2>
      <p className="race-help">
        <strong>Safe</strong> means a spot is mathematically guaranteed — no combination of results can take it away.
        <strong> Out</strong> means no combination of results can get the team in. When teams finish with identical
        records, tiebreaker rules decide; we never guess at those, so a team that would only get in (or miss out) on
        a tiebreaker shows as <strong>still alive</strong>.
      </p>
      {conferences.map(key => {
        const conf = picture[key]
        const rowsByTeamId = new Map(conf.rows.map(r => [r.team.id, r]))
        return (
          <div key={key} className="race-conference">
            <h2 className="bracket-region-title">{CONFERENCE_NAMES[key]}</h2>
            <p className="race-math-note">{mathNote(conf, computing, hasAnalysis)}</p>

            {conf.safe.length > 0 && (
              <div className="race-group">
                <h3>Safe — playoff spot guaranteed ({conf.safe.length})</h3>
                <ul className="race-list">{conf.safe.map(r => <TeamRow key={r.team.id} row={r} />)}</ul>
              </div>
            )}

            {conf.alive.length > 0 && (
              <div className="race-group">
                <h3>Still alive ({conf.alive.length})</h3>
                <ul className="race-list">{conf.alive.map(r => <TeamRow key={r.team.id} row={r} />)}</ul>
              </div>
            )}

            <KeyGames games={conf.keyGames} rowsByTeamId={rowsByTeamId} />

            {conf.out.length > 0 && (
              <details className="race-group race-out">
                <summary>Out of the playoffs ({conf.out.length} teams)</summary>
                <p>{conf.out.map(r => `${r.team.shortName} (${recordText(r)})`).join(' · ')}</p>
              </details>
            )}
          </div>
        )
      })}
    </section>
  )
}
