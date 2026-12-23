"""NCAA Division I men's college basketball — reuses the ESPN provider's
"basketball" sport family (code="mens-college-basketball", alongside the
NBA's code="nba"), with college-specific functions in providers/espn.py for
the scoreboard (needs groups=50), standings (repeated stat names per record
split, one group per conference) and roster (class year) — see their
docstrings for why. Each team's AP Top 25 rank rides along as "rank".
"""

from providers import espn

LEAGUES = {
    "ncaam": {"sport": "basketball", "code": "mens-college-basketball"},
}


def fetch_matches(league: str = "ncaam", scope: str = "all") -> dict:
    return espn.college_basketball_matches(scope=scope)


def fetch_standings(league: str = "ncaam") -> dict:
    return espn.college_basketball_standings()


def fetch_teams(league: str = "ncaam") -> dict:
    return espn.college_basketball_teams()


def fetch_team_detail(league: str, team_id) -> dict:
    return espn.college_basketball_team_detail(team_id)
