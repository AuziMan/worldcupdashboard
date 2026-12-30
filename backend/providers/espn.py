"""Generic ESPN site-api client — undocumented endpoints that power espn.com.
No auth, no published rate limit. Sport-aware via ESPN_SPORTS (base URLs +
the standings rank-stat key, which differs by sport — soccer uses "rank",
basketball and football use "playoffSeed"). Shared by six sport modules:
sports/soccer.py (mls), sports/nba.py (nba), sports/nfl.py (nfl),
sports/ncaaf.py (ncaaf), sports/ncaam.py (ncaam), and sports/nhl.py (nhl) — it's one HTTP client
for several sport families on the same underlying API, not duplicated per sport.

College football (ncaaf) reuses "football"'s ESPN_SPORTS entry with
code="college-football" for matches() only — its standings/teams/roster
shapes each differ enough from the generic parsing (and from NFL's own
football_team_detail()) to need their own college_football_*() functions
below; see each one's docstring for why.

Men's college basketball (ncaam) reuses "basketball"'s ESPN_SPORTS entry with
code="mens-college-basketball". Its scoreboard needs groups=50 (all of
Division I) or ESPN returns only a couple of featured games per day, and its
standings carry the same repeated-stat-names-per-split shape as college
football — see college_basketball_*() below.

Normalizes ESPN's JSON into the exact shape providers/football_data.py
already returns, so routes/sports code doesn't need to know which provider
served a given league.
"""

import concurrent.futures
import re
from datetime import datetime, timedelta, timezone

import requests

from providers import http
from scopes import day_bounds

ESPN_SPORTS = {
    "soccer": {
        "base": "https://site.api.espn.com/apis/site/v2/sports/soccer",
        "standings_base": "https://site.api.espn.com/apis/v2/sports/soccer",
        "rank_key": "rank",
    },
    "basketball": {
        "base": "https://site.api.espn.com/apis/site/v2/sports/basketball",
        "standings_base": "https://site.api.espn.com/apis/v2/sports/basketball",
        "rank_key": "playoffSeed",
    },
    "football": {
        "base": "https://site.api.espn.com/apis/site/v2/sports/football",
        "standings_base": "https://site.api.espn.com/apis/v2/sports/football",
        "rank_key": "playoffSeed",
    },
    "hockey": {
        "base": "https://site.api.espn.com/apis/site/v2/sports/hockey",
        "standings_base": "https://site.api.espn.com/apis/v2/sports/hockey",
        "rank_key": "playoffSeed",
    },
}

STATUS_MAP = {
    "STATUS_SCHEDULED": "SCHEDULED",
    "STATUS_IN_PROGRESS": "IN_PLAY",
    "STATUS_FIRST_HALF": "IN_PLAY",
    "STATUS_SECOND_HALF": "IN_PLAY",
    "STATUS_HALFTIME": "PAUSED",
    "STATUS_FINAL": "FINISHED",
    "STATUS_FULL_TIME": "FINISHED",
    "STATUS_POSTPONED": "POSTPONED",
    "STATUS_CANCELED": "CANCELLED",
    "STATUS_SUSPENDED": "SUSPENDED",
    "STATUS_DELAYED": "SUSPENDED",
}

# ESPN's `status.type.state` is a coarse, stable "pre"/"in"/"post" that every
# one of its many specific status names (STATUS_END_PERIOD, STATUS_FINAL_PEN,
# STATUS_OVERTIME, STATUS_END_OF_REGULATION, ...) rolls up into. STATUS_MAP only
# lists the names that need a non-default answer; everything else falls back to
# the state, so a status name we've never seen can't silently turn a live or
# finished game into "SCHEDULED".
STATE_MAP = {
    "pre": "SCHEDULED",
    "in": "IN_PLAY",
    "post": "FINISHED",
}


def map_status(status_type: dict) -> str:
    name = status_type.get("name")
    if name in STATUS_MAP:
        return STATUS_MAP[name]
    return STATE_MAP.get(status_type.get("state"), "SCHEDULED")


POSITION_MAP = {
    "Goalkeeper": "Goalkeeper",
    "Defender": "Defence",
    "Midfielder": "Midfield",
    "Forward": "Offence",
}


def _get(url: str) -> dict:
    r = http.get(url, timeout=10)
    r.raise_for_status()
    return r.json()


def _team(team_json: dict) -> dict:
    logos = team_json.get("logos") or []
    crest = team_json.get("logo") or (logos[0]["href"] if logos else None)
    return {
        "id": team_json.get("id"),
        "name": team_json.get("displayName"),
        "shortName": team_json.get("shortDisplayName") or team_json.get("abbreviation"),
        "crest": crest,
    }


def _minute(status: dict) -> int | None:
    clock = status.get("displayClock", "").strip("'")
    return int(clock) if clock.isdigit() else None


def _quarter_clock(status: dict, halves: bool = False) -> str | None:
    """Format basketball/football's live status as "Q3 · 8:42" (or "OT ·
    8:42" for overtime, "2OT" and up beyond that). Unlike soccer's "45'"
    displayClock — a single elapsed-minute count `_minute()` above parses
    directly — basketball/football report the quarter number and a
    *remaining* mm:ss-in-that-quarter clock separately, and a game's total
    length is nowhere near as fixed as a ~90-minute soccer match (stoppages,
    replay reviews, OT), so there's no reasonable elapsed-minutes number to
    derive from it either. This is what actually belongs on a live card —
    the same real quarter+clock ESPN's own site shows — not an
    elapsed-minutes estimate."""
    period = status.get("period")
    if not period:
        return None
    # College basketball plays two 20-minute halves, so period 3+ is overtime
    # (not Q3) and the label is "H1"/"H2" rather than a quarter.
    regulation = 2 if halves else 4
    if period <= regulation:
        label = f"{'H' if halves else 'Q'}{period}"
    else:
        label = "OT" if period == regulation + 1 else f"{period - regulation}OT"
    clock = status.get("displayClock")
    return f"{label} · {clock}" if clock else label


def _hockey_clock(status: dict, playoffs: bool) -> str | None:
    """Hockey's live status: "P2 · 12:34", "End P1" at an intermission, "OT ·
    3:10", "SO". A tied regular-season game goes to one overtime (period 4)
    then a shootout (5); playoff games just keep playing overtimes."""
    period = status.get("period")
    if not period:
        return None
    if period == 5 and not playoffs:
        return "SO"
    if period <= 3:
        label = f"P{period}"
    else:
        label = "OT" if period == 4 else f"{period - 3}OT"
    if (status.get("type") or {}).get("name") == "STATUS_END_PERIOD":
        return f"End {label}"
    clock = status.get("displayClock")
    return f"{label} · {clock}" if clock else label


def _hockey_decided_in(status_type: dict) -> str | None:
    """"OT"/"2OT"/"SO" for a game that needed extra time, else None — read
    from ESPN's own "Final/SO" wording."""
    m = re.match(r"^Final/(\d*OT|SO)$", status_type.get("shortDetail") or "")
    return m.group(1) if m else None


# ESPN's round names for the NCAA men's tournament headline, e.g. "NCAA Men's
# Basketball Championship - West Region - 1st Round" (the regionless rounds
# are "... - Final Four" / "... - National Championship"). ESPN's "1st Round"
# is the round of 64 and "2nd Round" the round of 32.
_NCAA_TOURNEY_RE = re.compile(
    r"^NCAA Men's Basketball Championship - (?:(\w+) Region - )?(.+)$"
)
_NCAA_TOURNEY_STAGES = {
    "First Four": "FIRST_FOUR",
    "1st Round": "ROUND_OF_64",
    "2nd Round": "ROUND_OF_32",
    "Sweet 16": "SWEET_16",
    "Elite 8": "ELITE_8",
    "Final Four": "FINAL_FOUR",
    "National Championship": "FINAL",
}


def _ncaa_tournament_round(comp: dict) -> tuple[str, str | None] | None:
    """(stage, region) if this competition is an NCAA tournament game, else
    None. Conference tournaments, NIT and the CBC Crown share the postseason
    but aren't part of the bracket, so they're deliberately not matched."""
    for note in comp.get("notes") or []:
        m = _NCAA_TOURNEY_RE.match(note.get("headline") or "")
        if m and m.group(2) in _NCAA_TOURNEY_STAGES:
            return _NCAA_TOURNEY_STAGES[m.group(2)], m.group(1)
    return None


_NFL_PLAYOFF_RE = re.compile(r"^(AFC|NFC) (Wild Card|Divisional) Playoffs$")
_NFL_CHAMPIONSHIP_RE = re.compile(r"^(AFC|NFC) Championship$")


def _nfl_playoff_round(comp: dict) -> tuple[str, str | None] | None:
    """(stage, conference) if this competition is an NFL playoff game, else
    None. The Pro Bowl shares the postseason ("Pro Bowl Games") but isn't
    part of the bracket, so it's deliberately not matched. Stages:
    WILD_CARD / DIVISIONAL / CONFERENCE (conference = "AFC"/"NFC") and
    SUPER_BOWL (no conference)."""
    for note in comp.get("notes") or []:
        headline = note.get("headline") or ""
        m = _NFL_PLAYOFF_RE.match(headline)
        if m:
            return ("WILD_CARD" if m.group(2) == "Wild Card" else "DIVISIONAL"), m.group(1)
        m = _NFL_CHAMPIONSHIP_RE.match(headline)
        if m:
            return "CONFERENCE", m.group(1)
        if headline.startswith("Super Bowl"):
            return "SUPER_BOWL", None
    return None


_CFP_ROUND_RE = re.compile(
    r"^College Football Playoff (First Round|Quarterfinal|Semifinal|National Championship)\b"
)
_CFP_STAGES = {
    "First Round": "CFP_FIRST_ROUND",
    "Quarterfinal": "CFP_QUARTERFINAL",
    "Semifinal": "CFP_SEMIFINAL",
    "National Championship": "CFP_CHAMPIONSHIP",
}
# Quarterfinals and semifinals are played at these six bowls. Matching the bowl
# itself drops the sponsor wording around it ("... at the Rose Bowl Game Pres.
# by Prudential"), which changes from year to year.
_CFP_BOWL_RE = re.compile(r"\b(Cotton|Fiesta|Orange|Peach|Rose|Sugar) Bowl\b")


def _cfp_round(comp: dict) -> tuple[str, str | None] | None:
    """(stage, bowl) if this competition is a College Football Playoff game,
    else None. The other bowls and the FCS Championship share the postseason
    (and this scoreboard) but aren't part of the bracket, so they're
    deliberately not matched. `bowl` is None for the first round (played on
    campus) and the championship."""
    for note in comp.get("notes") or []:
        headline = note.get("headline") or ""
        m = _CFP_ROUND_RE.match(headline)
        if m:
            bowl = _CFP_BOWL_RE.search(headline)
            return _CFP_STAGES[m.group(1)], bowl.group(0) if bowl else None
    return None


def _is_placeholder_team(team: dict) -> bool:
    """ESPN lists future playoff rounds ahead of time with negative-id "TBD"
    teams. Such a team is a slot, not a team."""
    return str(team.get("id") or "").startswith("-") or team.get("displayName") == "TBD"


def _slim_event(event: dict) -> dict:
    """Keep only the fields matches() reads. A groups=50 college-basketball
    day is ~190 KB of JSON (a busy NHL one ~335 KB), ~91 of them held at once while merging would be
    far more memory than Render's free tier has to spare, so each day is
    trimmed to what's needed the moment it arrives."""
    comp = (event.get("competitions") or [{}])[0]
    competitors = []
    for c in comp.get("competitors", []):
        team = c.get("team") or {}
        competitors.append({
            "homeAway": c.get("homeAway"),
            "score": c.get("score"),
            "curatedRank": c.get("curatedRank"),
            "team": {
                "id": team.get("id"),
                "displayName": team.get("displayName"),
                "shortDisplayName": team.get("shortDisplayName"),
                "abbreviation": team.get("abbreviation"),
                "logo": team.get("logo"),
                "logos": (team.get("logos") or [])[:1],
            },
        })
    return {
        "id": event.get("id"),
        "date": event.get("date"),
        "season": event.get("season"),
        "competitions": [{
            "status": comp.get("status", {}),
            "competitors": competitors,
            "notes": comp.get("notes") or [],
        }],
    }


def _scoreboard_day(base: str, code: str, date_str: str, groups: str | None = None, slim: bool = False) -> list | None:
    # The broken range query this replaced (see matches() below) was observed
    # in production to hang for ~30s from Render's IP before failing, instead
    # of failing fast like it does from other networks — enough to trip
    # gunicorn's worker timeout and take the whole process down. A per-day
    # query has only ever failed fast in testing, but since it's the same
    # ESPN endpoint behaving inconsistently by requester, one slow/failing day
    # out of the 91 in the window is swallowed here rather than allowed to
    # fail the whole fetch — better to show 90 days of matches than none.
    url = f"{base}/{code}/scoreboard?dates={date_str}"
    if groups:
        url += f"&groups={groups}"
    try:
        data = _get(url)
    except requests.exceptions.RequestException:
        return None  # failed day — callers flag the response as partial
    events = data.get("events", [])
    return [_slim_event(e) for e in events] if groups or slim else events


def _day_offsets(scope: str):
    """`scope` narrows the ±45-day window matches() would otherwise fetch
    one-request-per-day (see below) — "today" needs just 1 of those 91
    requests, "soon" 2, and so on; see scopes.py for the slice definitions."""
    first, last = day_bounds(scope, past=45, future=45)
    return range(first, last + 1)


def matches(
    sport: str,
    code: str,
    scope: str = "all",
    groups: str | None = None,
    curated_rank: bool = False,
    nfl_playoffs: bool = False,
    cfp: bool = False,
) -> dict:
    """`groups` is ESPN's scoreboard group filter (college basketball needs
    "50" = all of Division I); `curated_rank` copies each competitor's AP
    ranking (scoreboard `curatedRank`, 99 = unranked) onto the team as
    "rank". For NCAA tournament games (curated_rank only) it instead sets
    "stage"/"group" (round/region) and each team's "seed" — see
    _ncaa_tournament_round(). `nfl_playoffs` likewise sets "stage"/"group"
    (round/conference) for NFL playoff games — see _nfl_playoff_round(); seeds
    aren't in the scoreboard, so nfl_matches() adds them afterwards. `cfp` sets
    "stage" (round), "bowl" and each team's "seed" (1-12) for College Football
    Playoff games — see _cfp_round()."""
    cfg = ESPN_SPORTS[sport]
    now = datetime.now(timezone.utc)
    # The scoreboard endpoint used to take one `dates=start-end` range query
    # covering the whole ±45-day window below. ESPN broke that: a range query
    # — any range, even a same-day one — now returns a flat 400 ("Failed to
    # get events endpoint.") for football/basketball/soccer, while a single
    # `dates=YYYYMMDD` still works (UFC's scoreboard range in providers/ufc.py
    # is unaffected, so this is scoped to these sport families, not ESPN's
    # site-api as a whole). So: fetch one day at a time instead — in parallel,
    # since 91 of these serially would be slow — and merge, deduping by event
    # id in case a day boundary ever returns the same event twice. This also
    # drops the `limit=1000` param the old range call needed to beat ESPN's
    # 100-events-per-request cap: that cap was only ever a problem across a
    # wide multi-day range, never within a single day, and it turns out
    # `limit` on a *single*-day query doesn't just lift a cap — for college
    # football it silently drops events outright (71 vs 25 on the same
    # Saturday, tested directly against the raw endpoint), so it's better left
    # off entirely here.
    date_strs = [
        (now + timedelta(days=offset)).strftime("%Y%m%d")
        for offset in _day_offsets(scope)
    ]
    # max_workers is deliberately modest (not e.g. 16): Render's free tier has
    # very little CPU, and this pool's threads compete with gunicorn's own
    # request-handling threads (render.yaml) plus whatever other league's
    # matches() call might be running concurrently — a bigger pool just means
    # more simultaneous outbound connections fighting over the same sliver of
    # CPU, not a faster fetch. 10 (not the original 16) balances that against
    # cache.py now guaranteeing only one fetch per key runs at a time (no more
    # concurrent duplicate fetches piling up) and app.py warming this cache in
    # the background at boot rather than under live request pressure — both
    # of which make a slightly bigger burst safer than it was right after the
    # ESPN-range-query breakage, when this was still 16.
    events_by_id = {}
    partial = False
    with concurrent.futures.ThreadPoolExecutor(max_workers=10) as pool:
        per_day = pool.map(
            lambda d: _scoreboard_day(cfg["base"], code, d, groups, slim=sport == "hockey"), date_strs
        )
        for events in per_day:
            if events is None:
                partial = True
                continue
            for event in events:
                events_by_id[event.get("id")] = event

    results = []
    for event in sorted(events_by_id.values(), key=lambda e: e.get("date") or ""):
        comp = (event.get("competitions") or [{}])[0]
        status_type = comp.get("status", {}).get("type", {})
        status = map_status(status_type)

        competitors = comp.get("competitors", [])
        home = next((c for c in competitors if c.get("homeAway") == "home"), {})
        away = next((c for c in competitors if c.get("homeAway") == "away"), {})

        def score(c):
            val = c.get("score")
            if val in (None, ""):
                return None
            try:
                return int(val)
            except (TypeError, ValueError):
                # Malformed score from ESPN shouldn't take down the whole feed —
                # degrade this one field to "unavailable" instead.
                return None

        raw_status = comp.get("status", {})
        # Soccer's "45'" clock is a plain elapsed minute (_minute() parses it
        # directly); basketball/football instead report a quarter number
        # plus a countdown clock, which _quarter_clock() formats as "Q3 ·
        # 8:42" — surfaced as `period`, the same field MLB already uses for
        # "Top 5th", so the frontend needs no sport-specific handling.
        is_quarter_sport = sport in ("basketball", "football")
        is_hockey = sport == "hockey"
        period = None
        if status == "IN_PLAY" and is_quarter_sport:
            period = _quarter_clock(raw_status, halves=code == COLLEGE_BASKETBALL_CODE)
        elif status == "IN_PLAY" and is_hockey:
            period = _hockey_clock(raw_status, playoffs=(event.get("season") or {}).get("type") == 3)

        # A playoff game with TBD on both sides is just ESPN pre-listing a
        # future round — if it counted as a real game the app would think the
        # playoffs had started (hiding the run-in view, showing an empty
        # bracket). One real team is kept: it means the round before finished.
        # (CFP games aren't dropped: their dates and bowls are fixed in advance
        # and worth showing, and the frontend waits for a real team before
        # showing the bracket — see frontend/src/lib/cfpBracket.js.)
        if (
            (curated_rank and _ncaa_tournament_round(comp))
            or (nfl_playoffs and _nfl_playoff_round(comp))
        ) and _is_placeholder_team(home.get("team", {})) and _is_placeholder_team(away.get("team", {})):
            continue

        home_team = _team(home.get("team", {}))
        away_team = _team(away.get("team", {}))
        # In an NCAA tournament game ESPN's curatedRank is the team's *seed*
        # (1-16), not its AP rank — so it must not become a "rank" badge.
        tourney = _ncaa_tournament_round(comp) if curated_rank else None
        playoff = _nfl_playoff_round(comp) if nfl_playoffs else None
        if curated_rank:
            for side_team, side in ((home_team, home), (away_team, away)):
                current = (side.get("curatedRank") or {}).get("current")
                if tourney:
                    if isinstance(current, int) and 1 <= current <= 16:
                        side_team["seed"] = current
                elif isinstance(current, int) and 1 <= current <= 25:
                    side_team["rank"] = current

        cfp_game = _cfp_round(comp) if cfp else None
        if cfp_game:
            # In a CFP game ESPN's curatedRank is the team's playoff seed.
            for side_team, side in ((home_team, home), (away_team, away)):
                current = (side.get("curatedRank") or {}).get("current")
                if isinstance(current, int) and 1 <= current <= 12:
                    side_team["seed"] = current

        result = {
            "id": event.get("id"),
            "utcDate": event.get("date"),
            "status": status,
            "minute": _minute(raw_status) if status == "IN_PLAY" and not is_quarter_sport and not is_hockey else None,
            "period": period,
            "stage": (tourney or playoff or cfp_game or (None, None))[0],
            "group": (tourney or playoff or (None, None))[1],
            "homeTeam": home_team,
            "awayTeam": away_team,
            "score": {"fullTime": {"home": score(home), "away": score(away)}},
        }
        if cfp_game and cfp_game[1]:
            result["bowl"] = cfp_game[1]
        if is_hockey and status == "FINISHED" and _hockey_decided_in(status_type):
            result["decidedIn"] = _hockey_decided_in(status_type)
        results.append(result)

    # A failed day is dropped rather than failing the whole fetch, but the
    # response is flagged so cache.py re-tries it soon instead of holding the
    # hole for the slice's full (up to an hour) TTL.
    return {"matches": results, "partial": True} if partial else {"matches": results}


def standings(sport: str, code: str) -> dict:
    cfg = ESPN_SPORTS[sport]
    data = _get(f"{cfg['standings_base']}/{code}/standings")

    groups = []
    for child in data.get("children", []):
        table = []
        for entry in child.get("standings", {}).get("entries", []):
            stats = {s.get("name"): s.get("value") for s in entry.get("stats", [])}
            wins = int(stats.get("wins", 0))
            losses = int(stats.get("losses", 0))
            # Some sports (basketball, football) don't have a "points" stat that
            # means anything standard — wins is the closest sortable/displayable analog.
            points = wins if sport in ("basketball", "football") else int(stats.get("points", 0))
            row = {
                "position": int(stats.get(cfg["rank_key"], 0)),
                "team": _team(entry.get("team", {})),
                "playedGames": int(stats.get("gamesPlayed") or (wins + losses)),
                "won": wins,
                "draw": int(stats.get("ties", 0)),
                "lost": losses,
                "goalsFor": int(stats.get("pointsFor", 0)),
                "goalsAgainst": int(stats.get("pointsAgainst", 0)),
                "goalDifference": int(stats.get("pointDifferential", 0)),
                "points": points,
            }
            # ESPN's official playoff status ("Clinched Division", "Eliminated
            # from Playoff Contention", ...) — absent until the season is far
            # enough along that something is decided. Surfaced verbatim: we
            # never derive tiebreaker-dependent clinching ourselves.
            clinch = next((s for s in entry.get("stats", []) if s.get("name") == "clincher"), None)
            if clinch and clinch.get("displayValue"):
                row["clincher"] = clinch["displayValue"]
                row["clincherLabel"] = clinch.get("description")
            table.append(row)
        table.sort(key=lambda row: row["position"])
        groups.append({"group": child.get("name"), "table": table})

    return {"standings": groups}


def teams(sport: str, code: str) -> dict:
    cfg = ESPN_SPORTS[sport]
    data = _get(f"{cfg['base']}/{code}/teams")
    sports_list = data.get("sports") or [{}]
    leagues = sports_list[0].get("leagues") or [{}]
    team_list = [_team(t.get("team", {})) for t in leagues[0].get("teams", [])]
    return {"teams": team_list}


def team_detail(sport: str, code: str, team_id) -> dict:
    cfg = ESPN_SPORTS[sport]
    data = _get(f"{cfg['base']}/{code}/teams/{team_id}/roster")
    squad = []
    for athlete in data.get("athletes", []):
        position = (athlete.get("position") or {}).get("displayName")
        stat_values = {}
        categories = (
            athlete.get("statistics", {})
            .get("splits", {})
            .get("categories", [])
        )
        for category in categories:
            for stat in category.get("stats", []):
                stat_values[stat.get("name")] = stat.get("displayValue")

        selected_stats = {}
        for key, label in [
            ("appearances", "Apps"),
            ("totalGoals", "Goals"),
            ("goalAssists", "Assists"),
            ("saves", "Saves"),
            ("goalsConceded", "Goals against"),
            ("yellowCards", "Yellow cards"),
        ]:
            if stat_values.get(key) is not None:
                selected_stats[label] = stat_values[key]

        squad.append({
            "id": athlete.get("id"),
            "name": athlete.get("displayName"),
            "position": POSITION_MAP.get(position, position),
            "photo": (athlete.get("headshot") or {}).get("href"),
            "jersey": athlete.get("jersey"),
            "age": athlete.get("age"),
            "dateOfBirth": athlete.get("dateOfBirth"),
            "nationality": athlete.get("citizenship"),
            "height": athlete.get("displayHeight"),
            "weight": athlete.get("displayWeight"),
            "stats": selected_stats,
        })
    return {"coach": None, "squad": squad}


COLLEGE_FOOTBALL_BASE = f"{ESPN_SPORTS['football']['base']}/college-football"
COLLEGE_FOOTBALL_STANDINGS_URL = (
    f"{ESPN_SPORTS['football']['standings_base']}/college-football/standings"
)
COLLEGE_FOOTBALL_RANKINGS_URL = f"{COLLEGE_FOOTBALL_BASE}/rankings"


def _college_football_ap_ranks() -> dict:
    """team id -> current AP Top 25 rank. This is the one enrichment college
    football gets that no other sport here has — a national ranking
    independent of any team's own conference standings. ESPN's /rankings
    endpoint also carries a Coaches poll plus FCS/D-II polls; AP is the one
    most fans mean by "the rankings", so that's the only one surfaced.
    Teams outside the top 25 (the overwhelming majority) simply get no
    "rank" key at all — there's no "NR" badge worth rendering for them."""
    return _ap_ranks(COLLEGE_FOOTBALL_RANKINGS_URL)


def _ap_ranks(rankings_url: str) -> dict:
    data = _get(rankings_url)
    ap_poll = next(
        (p for p in data.get("rankings", []) if p.get("name") == "AP Top 25"),
        None,
    )
    if not ap_poll:
        return {}
    return {
        r["team"]["id"]: r["current"]
        for r in ap_poll.get("ranks", [])
        if r.get("team", {}).get("id") is not None
    }


def _walk_standings_groups(node: dict):
    """Yield (group_name, entries) for every node in a standings tree that
    carries its own entries. Most college football conferences report a flat
    list directly under themselves, but at least one (Sun Belt) reports zero
    entries at the conference level and nests two divisions ("Sun Belt -
    East"/"-West") one level deeper instead — recursing means both shapes
    come out as plain (name, entries) groups with no special-casing."""
    standings_block = node.get("standings") or {}
    entries = standings_block.get("entries")
    if entries:
        yield node.get("name"), entries
    for child in node.get("children", []):
        yield from _walk_standings_groups(child)


def college_football_standings() -> dict:
    """ESPN's college football standings entries can't be parsed by the
    generic standings() above: each entry repeats stat *names* ("wins",
    "pointsFor", ...) once per record split (overall/home/away/vs-division/
    vs-conference/vs-ranked-opponents/...), so a dict keyed by name silently
    keeps whichever split happened to come last (mostly zeroes) instead of
    the season totals. Keying by each stat's `type` instead — unique per
    split, e.g. "wins" vs "homerecord_wins" — picks out the right one. There
    is also no explicit "losses" stat at all; it only exists baked into the
    "overall" split's "W-L" summary string, so it's parsed out of that.
    """
    data = _get(COLLEGE_FOOTBALL_STANDINGS_URL)
    rank_key = ESPN_SPORTS["football"]["rank_key"].lower()
    ap_ranks = _college_football_ap_ranks()

    groups = []
    for name, entries in _walk_standings_groups(data):
        table = []
        for entry in entries:
            stat_by_type = {s.get("type"): s for s in entry.get("stats", [])}
            wins = int(stat_by_type.get("wins", {}).get("value") or 0)
            record = (stat_by_type.get("total", {}).get("summary") or "0-0").split("-")
            losses = int(record[1]) if len(record) > 1 and record[1].strip().isdigit() else 0
            team = _team(entry.get("team", {}))
            if team.get("id") in ap_ranks:
                team["rank"] = ap_ranks[team["id"]]
            table.append({
                "position": int(stat_by_type.get(rank_key, {}).get("value") or 0),
                "team": team,
                "playedGames": wins + losses,
                "won": wins,
                "draw": 0,
                "lost": losses,
                "goalsFor": int(stat_by_type.get("pointsfor", {}).get("value") or 0),
                "goalsAgainst": int(stat_by_type.get("pointsagainst", {}).get("value") or 0),
                "goalDifference": int(stat_by_type.get("pointdifferential", {}).get("value") or 0),
                "points": wins,
            })
        table.sort(key=lambda row: row["position"])
        groups.append({"group": name, "table": table})

    return {"standings": groups}


def college_football_teams() -> dict:
    """ESPN's plain /teams endpoint returns every college football division
    at once (FBS, FCS, D2, D3 — 761 teams) with no groups= filter that
    actually narrows it, which is far more than "college football" means to
    a visitor here. The standings endpoint is already properly scoped to
    FBS's ~11 conferences, so the team list is derived from that tree
    instead (~138 teams) rather than the noisy /teams response."""
    data = _get(COLLEGE_FOOTBALL_STANDINGS_URL)
    ap_ranks = _college_football_ap_ranks()
    seen = {}
    for _, entries in _walk_standings_groups(data):
        for entry in entries:
            team = _team(entry.get("team", {}))
            if team.get("id"):
                if team["id"] in ap_ranks:
                    team["rank"] = ap_ranks[team["id"]]
                seen[team["id"]] = team
    return {"teams": sorted(seen.values(), key=lambda t: t.get("name") or "")}


def nhl_standings() -> dict:
    """NHL standings by division (`level=3`; the default endpoint is
    conference-level), the way the league's own are read: the top 3 of each
    division make the playoffs. `losses` is regulation losses only — overtime
    and shootout losses earn a point and are their own column, so rows carry
    `overtimeLosses`, which the frontend shows in place of draws."""
    data = _get(f"{ESPN_SPORTS['hockey']['standings_base']}/nhl/standings?level=3")
    groups = []
    for name, entries in _walk_standings_groups(data):
        rows = []
        for entry in entries:
            stats = {s.get("name"): s.get("value") for s in entry.get("stats", [])}

            def stat(key):
                return int(stats.get(key) or 0)

            rows.append((stat("playoffSeed"), {
                "team": _team(entry.get("team", {})),
                "playedGames": stat("gamesPlayed"),
                "won": stat("wins"),
                "draw": 0,
                "lost": stat("losses"),
                "overtimeLosses": stat("otLosses"),
                "goalsFor": stat("pointsFor"),
                "goalsAgainst": stat("pointsAgainst"),
                "goalDifference": stat("pointDifferential"),
                "points": stat("points"),
            }))
        # playoffSeed is the conference-wide rank, with ESPN's tiebreakers
        # applied; the place within the division follows from that order.
        rows.sort(key=lambda r: (r[0] or 99, -r[1]["points"]))
        table = [{"position": i, **row} for i, (_, row) in enumerate(rows, 1)]
        groups.append({"group": name, "table": table})
    return {"standings": groups}


def nhl_team_detail(team_id) -> dict:
    """Hockey's roster is grouped by position ("Centers", "Goalies", ...) like
    football's is by unit, so team_detail() can't parse it either. It does
    name the head coach."""
    data = _get(f"{ESPN_SPORTS['hockey']['base']}/nhl/teams/{team_id}/roster")
    squad = []
    for group in data.get("athletes", []):
        for athlete in group.get("items", []):
            stats = {}
            hand = (athlete.get("hand") or {}).get("displayValue")
            position = (athlete.get("position") or {}).get("displayName")
            if hand:
                stats["Catches" if position == "Goaltender" else "Shoots"] = hand
            years = (athlete.get("experience") or {}).get("years")
            if years is not None:
                stats["NHL experience"] = f"{years} yr{'' if years == 1 else 's'}"
            squad.append({
                "id": athlete.get("id"),
                "name": athlete.get("displayName"),
                "position": position,
                "photo": (athlete.get("headshot") or {}).get("href"),
                "jersey": athlete.get("jersey"),
                "age": athlete.get("age"),
                "dateOfBirth": athlete.get("dateOfBirth"),
                "nationality": (athlete.get("birthPlace") or {}).get("country"),
                "height": athlete.get("displayHeight"),
                "weight": athlete.get("displayWeight"),
                "stats": stats,
            })
    coach = next(iter(data.get("coach") or []), None)
    name = " ".join(filter(None, (coach.get("firstName"), coach.get("lastName")))) if coach else None
    return {"coach": {"name": name} if name else None, "squad": squad}


def nfl_standings() -> dict:
    """standings() plus each team's `division` ("AFC East", ...). The default
    standings endpoint is conference-level only, but the playoff math needs
    divisions (4 division winners are guaranteed spots); ESPN's `level=3`
    variant is the same payload broken out by division, so one extra small
    request builds team id -> division. If it fails the rows just lack
    `division` and the frontend skips the clinch math."""
    data = standings("football", "nfl")
    try:
        cfg = ESPN_SPORTS["football"]
        divisions = _get(f"{cfg['standings_base']}/nfl/standings?level=3")
    except requests.exceptions.RequestException:
        return data
    division_of = {}
    for conference in divisions.get("children", []):
        for division in conference.get("children", []):
            for entry in (division.get("standings") or {}).get("entries", []):
                team_id = (entry.get("team") or {}).get("id")
                if team_id:
                    division_of[team_id] = division.get("name")
    for group in data["standings"]:
        for row in group["table"]:
            if row["team"]["id"] in division_of:
                row["division"] = division_of[row["team"]["id"]]
    return data


def nfl_matches(scope: str = "all") -> dict:
    """matches() plus, when any NFL playoff game is in the slice, each of its
    teams' playoff seed (1-7) from the standings' `playoffSeed` — the
    scoreboard carries no seeds. One extra request, and only for slices that
    contain playoff games; a standings failure just leaves seeds off."""
    data = matches("football", "nfl", scope=scope, nfl_playoffs=True)
    playoff_games = [m for m in data["matches"] if m.get("stage")]
    if not playoff_games:
        return data
    try:
        seeds = {
            row["team"]["id"]: row["position"]
            for group in standings("football", "nfl")["standings"]
            for row in group["table"]
            if 1 <= row["position"] <= 7
        }
    except requests.exceptions.RequestException:
        return data
    for game in playoff_games:
        for side in ("homeTeam", "awayTeam"):
            team = game.get(side) or {}
            if team.get("id") in seeds:
                team["seed"] = seeds[team["id"]]
    return data


def college_football_matches(scope: str = "all") -> dict:
    """Adds each team's current AP Top 25 rank on top of the generic
    matches() shape above — the same enrichment college_football_standings()
    and college_football_teams() do, extended to the scoreboard. Lives here
    rather than in matches() itself since no other sport it's shared with
    (soccer/basketball/NFL) has a comparable national ranking to attach."""
    data = matches("football", "college-football", scope=scope, cfp=True)
    ap_ranks = _college_football_ap_ranks()
    if ap_ranks:
        for event in data["matches"]:
            for side in ("homeTeam", "awayTeam"):
                team = event.get(side) or {}
                if team.get("id") in ap_ranks:
                    team["rank"] = ap_ranks[team["id"]]
    return data


def college_football_team_detail(team_id) -> dict:
    """Reuses football's grouped-by-unit roster shape (see
    football_team_detail above), but can't reuse its labels: a college
    athlete's "college" field is just the team whose roster we're already
    viewing (not an alma mater, unlike an NFL player's), and "experience" is
    a class year (Freshman/Sophomore/Junior/Senior) rather than professional
    experience — so this surfaces class year as "Class" and drops the
    self-referential college name instead."""
    data = _get(f"{COLLEGE_FOOTBALL_BASE}/teams/{team_id}/roster")
    squad = []
    for group in data.get("athletes", []):
        for athlete in group.get("items", []):
            experience = athlete.get("experience") or {}
            stats = {}
            if experience.get("displayValue"):
                stats["Class"] = experience["displayValue"]

            squad.append({
                "id": athlete.get("id"),
                "name": athlete.get("displayName"),
                "position": (athlete.get("position") or {}).get("displayName"),
                "photo": (athlete.get("headshot") or {}).get("href"),
                "jersey": athlete.get("jersey"),
                "age": athlete.get("age"),
                "dateOfBirth": athlete.get("dateOfBirth"),
                "nationality": (athlete.get("birthPlace") or {}).get("country"),
                "height": athlete.get("displayHeight"),
                "weight": athlete.get("displayWeight"),
                "stats": stats,
            })
    return {"coach": None, "squad": squad}


COLLEGE_BASKETBALL_CODE = "mens-college-basketball"
COLLEGE_BASKETBALL_BASE = f"{ESPN_SPORTS['basketball']['base']}/{COLLEGE_BASKETBALL_CODE}"
COLLEGE_BASKETBALL_STANDINGS_URL = (
    f"{ESPN_SPORTS['basketball']['standings_base']}/{COLLEGE_BASKETBALL_CODE}/standings"
)
# ESPN's group id for all of NCAA Division I; without it the scoreboard
# returns only a couple of featured games a day.
COLLEGE_BASKETBALL_GROUPS = "50"


def college_basketball_matches(scope: str = "all") -> dict:
    return matches(
        "basketball", COLLEGE_BASKETBALL_CODE, scope=scope,
        groups=COLLEGE_BASKETBALL_GROUPS, curated_rank=True,
    )


def college_basketball_standings() -> dict:
    """Same repeated-stat-names-per-record-split shape as college football
    (see college_football_standings), so stats are keyed by `type` to get the
    overall split rather than whichever split came last. One group per
    conference; "position" is ESPN's in-conference seed. (~6 MB upstream —
    cache.py gives this key a long TTL.)"""
    data = _get(COLLEGE_BASKETBALL_STANDINGS_URL)
    ap_ranks = _ap_ranks(f"{COLLEGE_BASKETBALL_BASE}/rankings")

    groups = []
    for name, entries in _walk_standings_groups(data):
        table = []
        for entry in entries:
            stat_by_type = {s.get("type"): s for s in entry.get("stats", [])}
            wins = int(float(stat_by_type.get("wins", {}).get("value") or 0))
            losses = int(float(stat_by_type.get("losses", {}).get("value") or 0))
            team = _team(entry.get("team", {}))
            if team.get("id") in ap_ranks:
                team["rank"] = ap_ranks[team["id"]]
            table.append({
                "position": int(float(stat_by_type.get("playoffseed", {}).get("value") or 0)),
                "team": team,
                "playedGames": wins + losses,
                "won": wins,
                "draw": 0,
                "lost": losses,
                "goalsFor": int(float(stat_by_type.get("pointsfor", {}).get("value") or 0)),
                "goalsAgainst": int(float(stat_by_type.get("pointsagainst", {}).get("value") or 0)),
                "goalDifference": int(float(stat_by_type.get("pointdifferential", {}).get("value") or 0)),
                "points": wins,
            })
        table.sort(key=lambda row: (row["position"] or 999, -row["won"]))
        groups.append({"group": name, "table": table})

    return {"standings": groups}


def college_basketball_teams() -> dict:
    """/teams is Division I only for basketball (~365 teams), but defaults to
    a 50-team page — limit=500 gets them all in one request."""
    data = _get(f"{COLLEGE_BASKETBALL_BASE}/teams?limit=500")
    sports_list = data.get("sports") or [{}]
    leagues = (sports_list[0].get("leagues") or [{}])
    ap_ranks = _ap_ranks(f"{COLLEGE_BASKETBALL_BASE}/rankings")
    team_list = []
    for t in leagues[0].get("teams", []):
        team = _team(t.get("team", {}))
        if team.get("id") in ap_ranks:
            team["rank"] = ap_ranks[team["id"]]
        team_list.append(team)
    team_list.sort(key=lambda t: t.get("name") or "")
    return {"teams": team_list}


def college_basketball_team_detail(team_id) -> dict:
    """Flat roster like the NBA's, but a college athlete's useful label is
    class year (Freshman/Sophomore/...), surfaced as "Class"."""
    data = _get(f"{COLLEGE_BASKETBALL_BASE}/teams/{team_id}/roster")
    squad = []
    for athlete in data.get("athletes", []):
        experience = athlete.get("experience") or {}
        stats = {}
        if experience.get("displayValue"):
            stats["Class"] = experience["displayValue"]
        squad.append({
            "id": athlete.get("id"),
            "name": athlete.get("displayName"),
            "position": (athlete.get("position") or {}).get("displayName"),
            "photo": (athlete.get("headshot") or {}).get("href"),
            "jersey": athlete.get("jersey"),
            "age": athlete.get("age"),
            "dateOfBirth": athlete.get("dateOfBirth"),
            "nationality": (athlete.get("birthPlace") or {}).get("country"),
            "height": athlete.get("displayHeight"),
            "weight": athlete.get("displayWeight"),
            "stats": stats,
        })
    return {"coach": None, "squad": squad}


def football_team_detail(code: str, team_id) -> dict:
    """Football's roster groups athletes by unit (offense/defense/specialTeam/
    injuredReserveOrOut/suspended/practiceSquad) instead of returning the flat
    per-athlete list soccer/basketball/baseball rosters use — team_detail()
    can't parse that shape (see module docstring), which is why sports/nfl.py
    used to stub this out entirely. This flattens every group into one squad
    list, keyed by each athlete's own specific position (e.g. "Quarterback",
    "Guard") rather than the coarse group label, same as soccer/basketball
    already do. No citizenship field exists on a football athlete, so
    birthPlace.country stands in for nationality; college and years of
    NFL experience — both present and football-relevant, unlike soccer's
    goals/assists — become the roster's "stats" instead."""
    cfg = ESPN_SPORTS["football"]
    data = _get(f"{cfg['base']}/{code}/teams/{team_id}/roster")
    squad = []
    for group in data.get("athletes", []):
        for athlete in group.get("items", []):
            college = athlete.get("college") or {}
            experience = athlete.get("experience") or {}
            stats = {}
            if college.get("name"):
                stats["College"] = college["name"]
            if experience.get("years") is not None:
                stats["NFL experience"] = f"{experience['years']} yrs"

            squad.append({
                "id": athlete.get("id"),
                "name": athlete.get("displayName"),
                "position": (athlete.get("position") or {}).get("displayName"),
                "photo": (athlete.get("headshot") or {}).get("href"),
                "jersey": athlete.get("jersey"),
                "age": athlete.get("age"),
                "dateOfBirth": athlete.get("dateOfBirth"),
                "nationality": (athlete.get("birthPlace") or {}).get("country"),
                "height": athlete.get("displayHeight"),
                "weight": athlete.get("displayWeight"),
                "stats": stats,
            })
    return {"coach": None, "squad": squad}
