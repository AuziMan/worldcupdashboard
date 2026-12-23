/* eslint-disable react/prop-types */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, LayoutGrid } from 'lucide-react'
import { SPORTS } from '@/lib/sports'
import { buildAgenda, countTodayBySport, orderSportsByActivity } from '@/lib/homeAgenda'
import { useFavorites } from '@/providers/FavoritesProvider'
import AgendaRow from './AgendaRow'
import SpoilerToggle from './SpoilerToggle'

// Rows shown per section before a "Show all" button — a full college
// basketball Saturday is 50+ games, and My teams / Live must stay on screen.
const SECTION_CAP = 8
const NUDGE_KEY = 'gamefold-pills-nudged'

function prefersReducedMotion() {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
}

// Tracks whether the sport-pill row has more to scroll in either direction,
// drives the edge arrows, and gives the row one gentle nudge per session the
// first time it turns out to overflow — a cue that works on touch screens,
// where there's no hover or visible scrollbar.
function useScrollCues(ref, dependency) {
  const [cues, setCues] = useState({ left: false, right: false })

  const update = useCallback(() => {
    const el = ref.current
    if (!el) return
    const left = el.scrollLeft > 4
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 4
    setCues(prev => (prev.left === left && prev.right === right ? prev : { left, right }))
  }, [ref])

  useEffect(() => {
    const el = ref.current
    if (!el) return undefined
    update()
    el.addEventListener('scroll', update, { passive: true })
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => {
      el.removeEventListener('scroll', update)
      observer.disconnect()
    }
  }, [ref, update, dependency])

  const canNudge = cues.right
  useEffect(() => {
    const el = ref.current
    if (!canNudge || !el || prefersReducedMotion()) return undefined
    try {
      if (sessionStorage.getItem(NUDGE_KEY)) return undefined
      sessionStorage.setItem(NUDGE_KEY, '1')
    } catch {
      return undefined // storage blocked: skip the nudge rather than repeat it every load
    }
    const out = setTimeout(() => el.scrollTo({ left: 56, behavior: 'smooth' }), 700)
    const back = setTimeout(() => el.scrollTo({ left: 0, behavior: 'smooth' }), 1400)
    return () => { clearTimeout(out); clearTimeout(back) }
  }, [canNudge, ref])

  function scrollBy(direction) {
    const el = ref.current
    if (!el) return
    el.scrollBy({ left: direction * el.clientWidth * 0.7, behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
  }

  return { cues, scrollBy }
}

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
  const filterRef = useRef(null)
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
  const counts = useMemo(() => countTodayBySport(games), [games])
  const chipOrder = useMemo(() => orderSportsByActivity(order, counts), [order, counts])
  const { cues, scrollBy } = useScrollCues(filterRef, chipOrder.join())
  const totalCount = Object.values(counts).reduce((a, b) => a + b, 0)

  const stillLoading = sportKey === 'all' ? loadingSports.size > 0 : loadingSports.has(sportKey)
  const filterLabel = sportKey === 'all' ? null : SPORTS[sportKey].label

  return (
    <div className="agenda">
      <div className="agenda-top">
        <h1 className="agenda-title">{filterLabel ? `${filterLabel} games` : 'Scores & schedule'}</h1>
        <SpoilerToggle />
      </div>

      <div className="agenda-filter-wrap">
      {cues.left && (
        <button type="button" className="agenda-filter-arrow agenda-filter-arrow--left" aria-label="Show earlier sports" onClick={() => scrollBy(-1)}>
          <ChevronLeft aria-hidden="true" />
        </button>
      )}
      <div className="agenda-filter" role="group" aria-label="Filter by sport" ref={filterRef}>
        {['all', ...chipOrder].map(key => {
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
      {cues.right && (
        <button type="button" className="agenda-filter-arrow agenda-filter-arrow--right" aria-label="Show more sports" onClick={() => scrollBy(1)}>
          <ChevronRight aria-hidden="true" />
        </button>
      )}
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
