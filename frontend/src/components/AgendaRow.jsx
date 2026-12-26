/* eslint-disable react/prop-types */
import { memo, useState } from 'react'
import { SPORTS } from '@/lib/sports'
import { formatTime } from '@/lib/liveFeed'
import { useSpoilers } from '@/providers/SpoilerProvider'
import FavoriteStar from './FavoriteStar'

// Team crest (or UFC fighter photo). Falls back to the first letter when the
// provider has no image or it fails to load, so names stay aligned.
function Crest({ src, label, photo }) {
  const [failed, setFailed] = useState(false)
  if (!src || failed) {
    return <span className="agenda-crest agenda-crest--placeholder" aria-hidden="true">{label?.[0] || '?'}</span>
  }
  return (
    <img
      className={`agenda-crest${photo ? ' agenda-crest--photo' : ''}`}
      src={src}
      alt=""
      loading="lazy"
      onError={() => setFailed(true)}
    />
  )
}

// One side of a game: [star] [logo] name .......... score. UFC/F1 have no team
// to favorite (`team` is null), so the star simply doesn't render for them.
// `showCrest` is off for F1, whose only image is a circuit outline, not a logo.
function Side({ label, image, team, leagueKey, score, dim, showCrest, photo }) {
  return (
    <div className={`agenda-side${dim ? ' agenda-side--dim' : ''}`}>
      <span className="agenda-star-slot">
        {team && <FavoriteStar league={leagueKey} team={team} />}
      </span>
      {showCrest && <Crest src={image} label={label} photo={photo} />}
      <span className="agenda-name">{label}</span>
      {score != null && <span className="agenda-score">{score}</span>}
    </div>
  )
}

// Tapping a row opens that sport's dashboard (where the full match modal
// lives). Same full-bleed-overlay-button-plus-raised-controls technique as
// MatchCard, so the stars stay clickable without nesting a <button> in one.
function AgendaRow({ game, onSelectSport }) {
  const { isScoreHidden, revealMatch } = useSpoilers()
  const sport = SPORTS[game.sportKey]
  const hidden = game.isFinal && isScoreHidden({ id: game.id, status: game.status })

  const hasScore = game.homeScore != null && game.awayScore != null
  const showScore = hasScore && !hidden
  const finalDecided = game.isFinal && !hidden
  let homeDim = false
  let awayDim = false
  if (finalDecided && hasScore && game.homeScore !== game.awayScore) {
    homeDim = game.homeScore < game.awayScore
    awayDim = game.awayScore < game.homeScore
  }
  if (finalDecided && game.winner) {
    homeDim = game.winner === 'right'
    awayDim = game.winner === 'left'
  }

  const lead = game.isLive ? 'LIVE' : game.isDelayed ? 'Updating' : game.isFinal ? 'FINAL' : formatTime(game.utcDate)
  const homeScoreText = hidden ? '–' : showScore ? game.homeScore : null
  const awayScoreText = hidden ? '–' : showScore ? game.awayScore : null
  const note = game.isLive
    ? game.statusText
    : game.isDelayed
      ? `As of ${formatTime(game.asOf)}`
      : game.isFinal
      ? game.resultText
      : game.sportKey === 'ufc' ? game.statusText : null
  const single = !game.labelRight
  const showCrest = game.sportKey !== 'f1'
  const photo = game.sportKey === 'ufc'

  return (
    <li
      className={`agenda-row${game.isLive ? ' agenda-row--live' : ''}${game.isFinal ? ' agenda-row--final' : ''}`}
      style={{ '--sport-accent': sport.accent }}
    >
      <button
        type="button"
        className="agenda-row-open"
        onClick={() => onSelectSport(game.sportKey)}
        aria-label={`${game.labelLeft}${single ? '' : ` versus ${game.labelRight}`}, ${game.leagueLabel}, ${lead}. Open ${sport.label}.`}
      />
      <div className="agenda-when">
        <span className="agenda-lead">{lead}</span>
        <span className="agenda-league">
          <img
            className="agenda-league-logo"
            src={sport.logo}
            alt=""
            loading="lazy"
            onError={e => { e.currentTarget.style.display = 'none' }}
          />
          {game.leagueLabel}
        </span>
      </div>
      <div className="agenda-teams">
        <Side label={game.labelLeft} image={game.imageLeft} team={game.home} leagueKey={game.leagueKey} score={homeScoreText} dim={homeDim} showCrest={showCrest} photo={photo} />
        {!single && (
          <Side label={game.labelRight} image={game.imageRight} team={game.away} leagueKey={game.leagueKey} score={awayScoreText} dim={awayDim} showCrest={showCrest} photo={photo} />
        )}
      </div>
      <div className="agenda-note">
        {hidden ? (
          <button type="button" className="agenda-reveal" onClick={() => revealMatch(game.id)}>
            Show score
          </button>
        ) : note}
      </div>
    </li>
  )
}

export default memo(AgendaRow)
