"""NHL reuses the ESPN provider (hockey is another sport family on the same
site API). Standings and rosters have their own functions in providers/espn.py:
hockey counts overtime losses separately and is read by division, and its
roster is grouped by position rather than being a flat list.
"""

from providers import espn

LEAGUES = {
    "nhl": {"sport": "hockey", "code": "nhl"},
}


def fetch_matches(league: str = "nhl", scope: str = "all") -> dict:
    cfg = LEAGUES[league]
    return espn.matches(cfg["sport"], cfg["code"], scope=scope)


def fetch_standings(league: str = "nhl") -> dict:
    return espn.nhl_standings()


def fetch_teams(league: str = "nhl") -> dict:
    cfg = LEAGUES[league]
    return espn.teams(cfg["sport"], cfg["code"])


def fetch_team_detail(league: str, team_id) -> dict:
    return espn.nhl_team_detail(team_id)
