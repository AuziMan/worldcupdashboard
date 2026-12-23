/* eslint-disable react/prop-types */
import { useMemo, useState } from 'react'
import { LayoutGrid } from 'lucide-react'
import { SPORTS } from '@/lib/sports'
import { buildAgenda, countBySport } from '@/lib/homeAgenda'
import { useFavorites } from '@/providers/FavoritesProvider'
import AgendaRow from './AgendaRow'
import SpoilerToggle from './SpoilerToggle'

// Rows shown per section before a "Show all" button — a full college
// basketball Saturday is 50+ games, and My teams / Live must stay on screen.
const SECTION_CAP = 8

function AgendaSection({ group, onSelectSport }) {
  const [expanded, setExpanded] = useState(false)
  const capped = group.tone !== 'mine' && group.tone !== 'live' && group.games.length > SECTION_CAP && !expanded
  const rows = capped ? group.games.slice(0, SECTION_CAP) : group.games

  return (
    <section className={`agenda-section${group.tone ? ` agenda-section--${group.tone}` : ''}`}>
      <header className="agenda-section-head">
        <h2>{group.label}</h2>
        {group.sub && <span>{group.sub}</span>}
        <span className="agenda-section-count">{group.games.length}</span>
      </header>
      <ul className="agenda-list">
        {rows.map(game => <AgendaRow key={game.id} game={game} onSelectSport={onSelectSport} />)}
      </ul>
      {capped && (
        <button type="button" className="agenda-more" onClick={() => setExpanded(true)}>
          Show all {group.games.length}
        </button>
      )}
    </section>
  )
}

// The homepage's main block: every sport's live, upcoming and just-finished
// games in one time-ordered list, favorites first, filterable by sport.
// Replaces the old ticker / wheel / rail, which only ever showed one game per
// sport and never a finished score.
export default function HomeAgenda({ order, games, loadingSports, loading, error, onSelectSport }) {
  const [sportKey, setSportKey] = useState('all')
  const { favorites, isFavorite } = useFavorites()

  const groups = useMemo(
    () => buildAgenda(games, {
      sportKey,
      isFavoriteGame: g =>
        Boolean((g.home && isFavorite(g.leagueKey, g.home.id)) || (g.away && isFavorite(g.leagueKey, g.away.id))),
    }),
    // `favorites` (not isFavorite) is what changes when a star is toggled.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [games, sportKey, favorites]
  )
  const counts = useMemo(() => countBySport(games), [games])
  const totalCount = Object.values(counts).reduce((a, b) => a + b, 0)

  const stillLoading = sportKey === 'all' ? loadingSports.size > 0 : loadingSports.has(sportKey)
  const filterLabel = sportKey === 'all' ? null : SPORTS[sportKey].label

  return (
    <div className="agenda">
      <div className="agenda-top">
        <h1 className="agenda-title">{filterLabel ? `${filterLabel} games` : 'Scores & schedule'}</h1>
        <SpoilerToggle />
      </div>

      <div className="agenda-filter" role="group" aria-label="Filter by sport">
        {['all', ...order].map(key => {
          const active = sportKey === key
          const count = key === 'all' ? totalCount : counts[key] || 0
          return (
            <button
              key={key}
              type="button"
              className={`agenda-chip${active ? ' agenda-chip--active' : ''}`}
              style={key === 'all' ? undefined : { '--sport-accent': SPORTS[key].accent }}
              aria-pressed={active}
              onClick={() => setSportKey(key)}
            >
              {key === 'all'
                ? <LayoutGrid className="agenda-chip-icon" aria-hidden="true" />
                : (
                  <img
                    className="agenda-chip-logo"
                    src={SPORTS[key].logo}
                    alt=""
                    loading="lazy"
                    onError={e => { e.currentTarget.style.display = 'none' }}
                  />
                )}
              {key === 'all' ? 'All' : SPORTS[key].label}
              <span className="agenda-chip-count">{count || '–'}</span>
            </button>
          )
        })}
      </div>

      {favorites.length === 0 && !error && (
        <p className="agenda-hint">Tap the ☆ next to any team to pin its games to the top of this page.</p>
      )}

      {loading ? (
        <p className="agenda-empty">Loading games…</p>
      ) : error ? (
        <p className="agenda-empty">Live data unavailable right now.</p>
      ) : groups.length === 0 ? (
        <p className="agenda-empty">
          {stillLoading
            ? 'Loading games…'
            : filterLabel
              ? `No ${filterLabel} games in the last day or the next week.`
              : 'No games in the last day or the next week.'}
        </p>
      ) : (
        groups.map(group => <AgendaSection key={group.key} group={group} onSelectSport={onSelectSport} />)
      )}

      {stillLoading && !loading && groups.length > 0 && <p className="agenda-loading-more">Loading more games…</p>}

      {filterLabel && (
        <button type="button" className="agenda-open-sport" onClick={() => onSelectSport(sportKey)}>
          Open {filterLabel} standings, teams & full schedule →
        </button>
      )}
    </div>
  )
}
