import { useState, useEffect, useMemo, useRef } from 'react'
import { useLeagueData } from './hooks/useLeagueData'
import Header from './components/Header'
import MatchSection from './components/MatchSection'
import Standings from './components/Standings'
import MatchModal from './components/MatchModal'
import AdminPanel from './components/AdminPanel'
import BracketView from './components/BracketView'
import ChampionsLeagueBracket from './components/ChampionsLeagueBracket'
import MarchMadnessBracket from './components/MarchMadnessBracket'
import CfpBracket from './components/CfpBracket'
import NflPlayoffs from './components/NflPlayoffs'
import { hasPlayoffStatus } from './lib/nflPlayoffPicture'
import HomePage from './components/HomePage'
import ComingSoonPage from './components/ComingSoonPage'
import TeamsView from './components/TeamsView'
import FightSection from './components/FightSection'
import FightModal from './components/FightModal'
import RankingsView from './components/RankingsView'
import RaceSection from './components/RaceSection'
import F1Calendar from './components/F1Calendar'
import F1StandingsView from './components/F1StandingsView'
import SessionModal from './components/SessionModal'
import StaleBanner from './components/StaleBanner'
import { useUfcData } from './hooks/useUfcData'
import { useF1Data } from './hooks/useF1Data'
import { useLiveLeagues } from './hooks/useLiveLeagues'
import { CalendarDays, Flag, GitFork, ListOrdered, Swords, Table2, UsersRound } from 'lucide-react'
import Seo from './components/Seo'
import { currentSeasonOnly, hasKnockout } from './lib/uclBracket'
import { hasCfpBracket } from './lib/cfpBracket'
import { SPORTS } from './lib/sports'
import './App.css'
import './styles/redesign.css'

const LEAGUES = {
  epl: {
    label: 'Premier League',
    name: 'Premier League',
    subtitle: 'England',
    logo: 'https://crests.football-data.org/PL.png',
    tabs: ['Matches', 'Teams', 'Standings'],
    attribution: 'football-data.org',
    accent: '#2563eb',
  },
  laliga: {
    label: 'La Liga',
    name: 'La Liga',
    subtitle: 'Spain',
    logo: 'https://crests.football-data.org/PD.png',
    tabs: ['Matches', 'Teams', 'Standings'],
    attribution: 'football-data.org',
    accent: '#EE8707',
  },
  ucl: {
    label: 'Champions League',
    name: 'UEFA Champions League',
    subtitle: 'Europe',
    logo: 'https://crests.football-data.org/CL.png',
    // 'Bracket' only shows once this season's knockout games exist (see
    // SoccerDashboard), usually from the end of January.
    tabs: ['Matches', 'Teams', 'Standings', 'Bracket'],
    attribution: 'football-data.org',
    accent: '#4F46E5',
  },
  mls: {
    label: 'MLS',
    name: 'Major League Soccer',
    subtitle: 'USA · Canada',
    logo: 'https://a.espncdn.com/i/leaguelogos/soccer/500/19.png',
    tabs: ['Matches', 'Teams', 'Standings'],
    attribution: 'ESPN',
    accent: '#00B140',
  },
  // Last in the switcher on purpose: WC 2026 finished July 19, 2026 — every
  // match is FINISHED and there's nothing upcoming until WC 2030 fixtures
  // populate under football-data.org's evergreen "WC" competition code (see
  // sports/soccer.py). Keep the tab/bracket code intact rather than removing
  // it — this comes back to life on its own once that data exists.
  wc: {
    label: 'World Cup',
    name: 'FIFA World Cup 2026',
    subtitle: '48 teams · One champion',
    logo: 'https://crests.football-data.org/wm26.png',
    tabs: ['Matches', 'Teams', 'Standings', 'Bracket'],
    attribution: 'football-data.org',
    accent: '#F5A623',
  },
}

const LEAGUE_KEYS = Object.keys(LEAGUES)

const MLB_LEAGUE = {
  label: 'MLB',
  name: 'Major League Baseball',
  subtitle: 'USA · Canada',
  logo: SPORTS.mlb.logo,
  tabs: ['Matches', 'Teams', 'Standings'],
  attribution: 'MLB Stats API',
  accent: '#041E42',
}

const NBA_LEAGUE = {
  label: 'NBA',
  name: 'National Basketball Association',
  subtitle: 'USA · Canada',
  logo: SPORTS.nba.logo,
  tabs: ['Matches', 'Teams', 'Standings'],
  attribution: 'ESPN',
  accent: '#C8102E',
}

const NFL_LEAGUE = {
  label: 'NFL',
  name: 'National Football League',
  subtitle: 'USA',
  logo: SPORTS.nfl.logo,
  // 'Playoffs' only shows once ESPN reports clinch/elimination status or
  // playoff games exist (see SingleSportDashboard).
  tabs: ['Matches', 'Teams', 'Standings', 'Playoffs'],
  attribution: 'ESPN',
  accent: '#013369',
}

const NHL_LEAGUE = {
  label: 'NHL',
  name: 'National Hockey League',
  subtitle: 'USA · Canada',
  logo: SPORTS.nhl.logo,
  tabs: ['Matches', 'Teams', 'Standings'],
  attribution: 'ESPN',
  accent: SPORTS.nhl.accent,
}

const NCAAF_LEAGUE = {
  label: 'NCAAF',
  name: 'NCAA Football',
  subtitle: 'FBS · USA',
  logo: SPORTS.ncaaf.logo,
  // 'Bracket' (College Football Playoff) only shows while hasCfpBracket() —
  // from the field being set until the first-round games age out.
  tabs: ['Matches', 'Teams', 'Standings', 'Bracket'],
  attribution: 'ESPN',
  accent: '#8B2323',
}

const NCAAM_LEAGUE = {
  label: 'NCAAM',
  name: "NCAA Men's Basketball",
  subtitle: 'Division I · USA',
  logo: SPORTS.ncaam.logo,
  // 'Bracket' only shows once NCAA Tournament games exist (see
  // SingleSportDashboard) — March Madness, not year-round.
  tabs: ['Matches', 'Teams', 'Standings', 'Bracket'],
  attribution: 'ESPN',
  accent: '#E8710A',
}

const UFC_LEAGUE = {
  label: 'UFC',
  name: 'Ultimate Fighting Championship',
  subtitle: 'Worldwide',
  logo: SPORTS.ufc.logo,
  tabs: ['Events', 'Rankings'],
  attribution: 'ESPN',
  accent: '#D20A0A',
}

const F1_LEAGUE = {
  label: 'F1',
  name: 'Formula 1',
  subtitle: 'Worldwide',
  logo: SPORTS.f1.logo,
  tabs: ['Races', 'Calendar', 'Standings'],
  attribution: 'OpenF1 and ESPN',
  accent: '#E10600',
}

const API_BASE = import.meta.env.VITE_API_URL || ''
const TAB_ICONS = {
  Matches: CalendarDays,
  Teams: UsersRound,
  Standings: Table2,
  Bracket: GitFork,
  Playoffs: GitFork,
  Events: Swords,
  Rankings: ListOrdered,
  Races: Flag,
  Calendar: CalendarDays,
}

// A modal is opened with the match object that was clicked, which is a
// snapshot — it would keep showing that moment's score/status for as long as
// it stays open. Resolve it against the latest polled list by id instead
// (falling back to the snapshot if it has left the loaded window).
function freshest(selected, matchData) {
  if (!selected) return null
  return matchData?.matches?.find(m => m.id === selected.id) ?? selected
}

// Tabs that read `standings`, which loads independently of (and usually
// after) the matches the first paint waits on.
const STANDINGS_TABS = ['Standings', 'Teams', 'Rankings', 'Playoffs']

function SoccerDashboard({ onHome }) {
  const [league, setLeague] = useState('epl')
  const [selectedTab, setTab] = useState('Matches')
  const [selectedMatch, setSelectedMatch] = useState(null)
  const { matches: allMatches, standings, standingsError, loading, error, lastFetched, isStale, isLiveMode, refresh } = useLeagueData(league)
  // The "past" slice reaches back a year, into last season. A cup's field and
  // bracket change completely each season, so mixing the two would show last
  // season's bracket (and clubs) as this one's.
  const matches = useMemo(() => (league === 'ucl' ? currentSeasonOnly(allMatches) : allMatches), [league, allMatches])
  const tabs = LEAGUES[league].tabs.filter(t => t !== 'Bracket' || league !== 'ucl' || hasKnockout(matches))
  const tab = tabs.includes(selectedTab) ? selectedTab : 'Matches'
  const liveCounts = useLiveLeagues(LEAGUE_KEYS)
  const userPickedLeague = useRef(false)
  const checkedLiveDefault = useRef(false)

  // Open on a league that has a game in progress instead of always the
  // default — otherwise e.g. a live La Liga game is invisible until the user
  // thinks to switch tabs. Decided once, on the first answer, and never over
  // a league the user already picked themselves.
  useEffect(() => {
    if (!liveCounts || userPickedLeague.current || checkedLiveDefault.current) return
    checkedLiveDefault.current = true
    if (liveCounts[league] > 0) return
    const firstLive = LEAGUE_KEYS.find(key => liveCounts[key] > 0)
    if (firstLive) {
      setLeague(firstLive)
      if (!LEAGUES[firstLive].tabs.includes(tab)) setTab('Matches')
    }
  }, [liveCounts, league, tab])

  const activeLeague = LEAGUES[league]
  const seoDescription = `Follow ${activeLeague.name} ${tab.toLowerCase()}, live scores, fixtures, results, teams, and standings on GAMEFOLD.`

  function selectLeague(key) {
    userPickedLeague.current = true
    setLeague(key)
    if (!LEAGUES[key].tabs.includes(tab)) setTab('Matches')
  }

  return (
    <div className={`app${isStale ? ' app--stale' : ''}`} style={{ '--league-accent': activeLeague.accent }}>
      <Seo title={`${tab} — ${activeLeague.name}`} description={seoDescription} />
      <Header league={activeLeague} lastFetched={lastFetched} isStale={isStale} onRefresh={refresh} loading={loading} onHome={onHome} />

      <nav className="tab-nav league-nav">
        {Object.entries(LEAGUES).map(([key, l]) => (
          <button
            key={key}
            className={`tab-btn ${league === key ? 'tab-btn--active' : ''}`}
            onClick={() => selectLeague(key)}
            aria-pressed={league === key}
          >
            {l.label}
            {liveCounts?.[key] > 0 && (
              <span className="live-dot" role="img" aria-label={`${liveCounts[key]} live ${liveCounts[key] === 1 ? 'game' : 'games'}`} />
            )}
          </button>
        ))}
      </nav>

      <nav className="tab-nav">
        {tabs.map(t => {
          const TabIcon = TAB_ICONS[t]
          return (
            <button
              key={t}
              className={`tab-btn ${tab === t ? 'tab-btn--active' : ''}`}
              onClick={() => setTab(t)}
              aria-current={tab === t ? 'page' : undefined}
            >
              <TabIcon aria-hidden="true" />
              {t}
            </button>
          )
        })}
      </nav>

      <main className="main-content">
        {isStale && <StaleBanner lastFetched={lastFetched} />}

        {error && !matches && (
          <div className="error-banner">
            <strong>Having trouble loading match data.</strong>
            <p>The server may be waking up — please wait a moment and try refreshing.</p>
          </div>
        )}

        {loading && !matches && (
          <div className="loading-state">
            <div className="spinner" />
            <p>Loading {activeLeague.name} data…</p>
          </div>
        )}

        {!loading && !standings && !standingsError && STANDINGS_TABS.includes(tab) && (
          <div className="loading-state">
            <div className="spinner" />
            <p>Loading {activeLeague.name} standings…</p>
          </div>
        )}

        {standingsError && !standings && STANDINGS_TABS.includes(tab) && (
          <p className="empty-state" role="status">Standings are unavailable right now — they&apos;ll appear as soon as the server responds.</p>
        )}

        {!loading && matches && tab === 'Matches' && (
          <MatchSection matches={matches} onSelectMatch={setSelectedMatch} league={league} />
        )}

        {!loading && standings && tab === 'Standings' && (
          <Standings standings={standings} matches={matches} highlightTop={league === 'wc'} league={league} />
        )}

        {!loading && standings && tab === 'Teams' && (
          <TeamsView matches={matches} standings={standings} league={league} />
        )}

        {!loading && matches && tab === 'Bracket' && (
          league === 'ucl'
            ? <ChampionsLeagueBracket matches={matches} onSelectMatch={setSelectedMatch} />
            : <BracketView matches={matches} onSelectMatch={setSelectedMatch} />
        )}
      </main>

      <footer className="footer">
        <p>
          Data provided by {activeLeague.attribution} ·{' '}
          Refreshes every minute{isLiveMode ? ' · Live mode active' : ''}
        </p>
      </footer>

      {selectedMatch && (
        <MatchModal match={freshest(selectedMatch, matches)} league={league} onClose={() => setSelectedMatch(null)} />
      )}
    </div>
  )
}

function SingleSportDashboard({ leagueKey, config, onHome }) {
  const [selectedTab, setTab] = useState('Matches')
  const [selectedMatch, setSelectedMatch] = useState(null)
  const { matches, standings, standingsError, loading, error, lastFetched, isStale, isLiveMode, refresh } = useLeagueData(leagueKey)
  // A Bracket tab only exists while the data has tournament/playoff games (the
  // backend tags them with a `stage`); if it disappears, fall back to Matches.
  const hasBracket = leagueKey === 'ncaaf'
    ? hasCfpBracket(matches)
    : Boolean(matches?.matches?.some(m => m.stage))
  // NFL's Playoffs tab also covers the run-in (who's in/out, key games), so it
  // appears as soon as ESPN reports any clinch/elimination status.
  const optionalTabs = { Bracket: hasBracket, Playoffs: hasBracket || hasPlayoffStatus(standings) }
  const tabs = config.tabs.filter(t => optionalTabs[t] ?? true)
  const tab = tabs.includes(selectedTab) ? selectedTab : 'Matches'

  return (
    <div className={`app${isStale ? ' app--stale' : ''}`} style={{ '--league-accent': config.accent }}>
      <Header league={config} lastFetched={lastFetched} isStale={isStale} onRefresh={refresh} loading={loading} onHome={onHome} />

      <nav className="tab-nav">
        {tabs.map(t => (
          <button
            key={t}
            className={`tab-btn ${tab === t ? 'tab-btn--active' : ''}`}
            onClick={() => setTab(t)}
            aria-current={tab === t ? 'page' : undefined}
          >
            {t}
          </button>
        ))}
      </nav>

      <main className="main-content">
        {isStale && <StaleBanner lastFetched={lastFetched} />}

        {error && !matches && (
          <div className="error-banner">
            <strong>Having trouble loading match data.</strong>
            <p>The server may be waking up — please wait a moment and try refreshing.</p>
          </div>
        )}

        {loading && !matches && (
          <div className="loading-state">
            <div className="spinner" />
            <p>Loading {config.name} data…</p>
          </div>
        )}

        {!loading && !standings && !standingsError && STANDINGS_TABS.includes(tab) && (
          <div className="loading-state">
            <div className="spinner" />
            <p>Loading {config.name} standings…</p>
          </div>
        )}

        {standingsError && !standings && STANDINGS_TABS.includes(tab) && (
          <p className="empty-state" role="status">Standings are unavailable right now — they&apos;ll appear as soon as the server responds.</p>
        )}

        {!loading && matches && tab === 'Matches' && (
          <MatchSection matches={matches} onSelectMatch={setSelectedMatch} showProgress={false} league={leagueKey} />
        )}

        {!loading && standings && tab === 'Standings' && (
          <Standings standings={standings} matches={matches} highlightTop={false} league={leagueKey} />
        )}

        {!loading && standings && tab === 'Teams' && (
          <TeamsView matches={matches} standings={standings} league={leagueKey} />
        )}

        {!loading && matches && tab === 'Bracket' && (
          leagueKey === 'ncaaf'
            ? <CfpBracket matches={matches} onSelectMatch={setSelectedMatch} />
            : <MarchMadnessBracket matches={matches} onSelectMatch={setSelectedMatch} />
        )}

        {!loading && matches && standings && tab === 'Playoffs' && (
          <NflPlayoffs matches={matches} standings={standings} onSelectMatch={setSelectedMatch} />
        )}
      </main>

      <footer className="footer">
        <p>
          Data provided by {config.attribution} ·{' '}
          Refreshes every minute{isLiveMode ? ' · Live mode active' : ''}
        </p>
      </footer>

      {selectedMatch && (
        <MatchModal match={freshest(selectedMatch, matches)} league={leagueKey} onClose={() => setSelectedMatch(null)} />
      )}
    </div>
  )
}

function UfcDashboard({ onHome }) {
  const [tab, setTab] = useState('Events')
  const [selectedFight, setSelectedFight] = useState(null)
  const { matches, standings, standingsError, loading, error, lastFetched, isStale, isLiveMode, refresh } = useUfcData()

  return (
    <div className={`app${isStale ? ' app--stale' : ''}`} style={{ '--league-accent': UFC_LEAGUE.accent }}>
      <Header league={UFC_LEAGUE} lastFetched={lastFetched} isStale={isStale} onRefresh={refresh} loading={loading} onHome={onHome} />

      <nav className="tab-nav">
        {UFC_LEAGUE.tabs.map(t => {
          const TabIcon = TAB_ICONS[t]
          return (
            <button
              key={t}
              className={`tab-btn ${tab === t ? 'tab-btn--active' : ''}`}
              onClick={() => setTab(t)}
              aria-current={tab === t ? 'page' : undefined}
            >
              <TabIcon aria-hidden="true" />
              {t}
            </button>
          )
        })}
      </nav>

      <main className="main-content">
        {isStale && <StaleBanner lastFetched={lastFetched} />}

        {error && !matches && (
          <div className="error-banner">
            <strong>Having trouble loading fight data.</strong>
            <p>The server may be waking up — please wait a moment and try refreshing.</p>
          </div>
        )}

        {loading && !matches && (
          <div className="loading-state">
            <div className="spinner" />
            <p>Loading {UFC_LEAGUE.name} data…</p>
          </div>
        )}

        {!loading && !standings && !standingsError && STANDINGS_TABS.includes(tab) && (
          <div className="loading-state">
            <div className="spinner" />
            <p>Loading {UFC_LEAGUE.name} standings…</p>
          </div>
        )}

        {standingsError && !standings && STANDINGS_TABS.includes(tab) && (
          <p className="empty-state" role="status">Standings are unavailable right now — they&apos;ll appear as soon as the server responds.</p>
        )}

        {!loading && matches && tab === 'Events' && (
          <FightSection matches={matches} onSelectMatch={setSelectedFight} />
        )}

        {!loading && standings && tab === 'Rankings' && (
          <RankingsView standings={standings} />
        )}
      </main>

      <footer className="footer">
        <p>
          Data provided by {UFC_LEAGUE.attribution} ·{' '}
          Refreshes every minute{isLiveMode ? ' · Live mode active' : ''}
        </p>
      </footer>

      {selectedFight && (
        <FightModal match={freshest(selectedFight, matches)} onClose={() => setSelectedFight(null)} />
      )}
    </div>
  )
}

function F1Dashboard({ onHome }) {
  const [tab, setTab] = useState('Races')
  const [selectedRace, setSelectedRace] = useState(null)
  const { matches, standings, standingsError, loading, scheduleLoaded, error, lastFetched, isStale, isLiveMode, refresh } = useF1Data()
  // Nothing to show yet, but the rest of the season is still on its way.
  const schedulePending = loading || (!scheduleLoaded && !matches?.matches?.length)

  return (
    <div className={`app${isStale ? ' app--stale' : ''}`} style={{ '--league-accent': F1_LEAGUE.accent }}>
      <Header league={F1_LEAGUE} lastFetched={lastFetched} isStale={isStale} onRefresh={refresh} loading={loading} onHome={onHome} />

      <nav className="tab-nav">
        {F1_LEAGUE.tabs.map(t => {
          const TabIcon = TAB_ICONS[t]
          return (
            <button
              key={t}
              className={`tab-btn ${tab === t ? 'tab-btn--active' : ''}`}
              onClick={() => setTab(t)}
              aria-current={tab === t ? 'page' : undefined}
            >
              <TabIcon aria-hidden="true" />
              {t}
            </button>
          )
        })}
      </nav>

      <main className="main-content">
        {isStale && <StaleBanner lastFetched={lastFetched} />}

        {error && !matches && (
          <div className="error-banner">
            <strong>Having trouble loading race data.</strong>
            <p>The server may be waking up — please wait a moment and try refreshing.</p>
          </div>
        )}

        {schedulePending && !matches?.matches?.length && !error && !STANDINGS_TABS.includes(tab) && (
          <div className="loading-state">
            <div className="spinner" />
            <p>Loading {F1_LEAGUE.name} data…</p>
          </div>
        )}

        {!loading && !standings && !standingsError && STANDINGS_TABS.includes(tab) && (
          <div className="loading-state">
            <div className="spinner" />
            <p>Loading {F1_LEAGUE.name} standings…</p>
          </div>
        )}

        {standingsError && !standings && STANDINGS_TABS.includes(tab) && (
          <p className="empty-state" role="status">Standings are unavailable right now — they&apos;ll appear as soon as the server responds.</p>
        )}

        {!schedulePending && matches && tab === 'Races' && (
          <RaceSection matches={matches} onSelectMatch={setSelectedRace} onOpenCalendar={() => setTab('Calendar')} />
        )}

        {!schedulePending && matches && tab === 'Calendar' && (
          <F1Calendar matches={matches} onSelectMatch={setSelectedRace} />
        )}

        {!loading && standings && tab === 'Standings' && (
          <F1StandingsView standings={standings} />
        )}
      </main>

      <footer className="footer">
        <p>
          Data provided by {F1_LEAGUE.attribution} ·{' '}
          Refreshes every minute{isLiveMode ? ' · Live mode active' : ''}
        </p>
      </footer>

      {selectedRace && (
        <SessionModal match={freshest(selectedRace, matches)} onClose={() => setSelectedRace(null)} />
      )}
    </div>
  )
}

function sportFromHash() {
  const value = window.location.hash.slice(1)
  return ['soccer', 'mlb', 'nba', 'nfl', 'nhl', 'ncaaf', 'ncaam', 'ufc', 'f1'].includes(value) ? value : null
}

export default function App() {
  const isAdmin = window.location.hash === '#admin'
  const [sport, setSport] = useState(sportFromHash)

  useEffect(() => {
    if (!isAdmin && !sessionStorage.getItem('_wcd_visited')) {
      fetch(`${API_BASE}/api/analytics/visit`, { method: 'POST' }).catch(() => {})
      sessionStorage.setItem('_wcd_visited', '1')
    }
  }, [isAdmin])

  useEffect(() => {
    const handleHashChange = () => setSport(sportFromHash())
    window.addEventListener('hashchange', handleHashChange)
    return () => window.removeEventListener('hashchange', handleHashChange)
  }, [])

  function selectSport(nextSport) {
    setSport(nextSport)
    window.location.hash = nextSport
  }

  function goHome() {
    setSport(null)
    window.location.hash = 'home'
  }

  if (isAdmin) return <><Seo title="Admin | GAMEFOLD" robots="noindex, nofollow" /><AdminPanel /></>
  if (!sport) return <><Seo title="GAMEFOLD — Live Sports Scores, Fixtures & Standings" /><HomePage onSelectSport={selectSport} /></>
  if (sport === 'soccer') return <SoccerDashboard onHome={goHome} />
  if (sport === 'mlb') return <SingleSportDashboard leagueKey="mlb" config={MLB_LEAGUE} onHome={goHome} />
  if (sport === 'nba') return <SingleSportDashboard leagueKey="nba" config={NBA_LEAGUE} onHome={goHome} />
  if (sport === 'nfl') return <SingleSportDashboard leagueKey="nfl" config={NFL_LEAGUE} onHome={goHome} />
  if (sport === 'nhl') return <SingleSportDashboard leagueKey="nhl" config={NHL_LEAGUE} onHome={goHome} />
  if (sport === 'ncaaf') return <SingleSportDashboard leagueKey="ncaaf" config={NCAAF_LEAGUE} onHome={goHome} />
  if (sport === 'ncaam') return <SingleSportDashboard leagueKey="ncaam" config={NCAAM_LEAGUE} onHome={goHome} />
  if (sport === 'ufc') return <UfcDashboard onHome={goHome} />
  if (sport === 'f1') return <F1Dashboard onHome={goHome} />
  return (
    <>
      <Seo title={`${sport.toUpperCase()} Scores — Coming Soon`} description={`${sport.toUpperCase()} scores, schedules, standings, and postseason coverage are coming to GAMEFOLD.`} />
      <ComingSoonPage sport={sport} onHome={goHome} />
    </>
  )
}
