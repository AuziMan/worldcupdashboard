"""football-data.org provider — powers wc (World Cup), epl (Premier League),
laliga (Primera Division) and ucl (Champions League) via sports/soccer.py. Our
API key's TIER_ONE plan covers all four competitions.
"""

import threading
import time
from collections import deque
from datetime import datetime, timedelta, timezone

from config import API_KEY, FOOTBALL_DATA_BASE_URL
from providers import http
from scopes import day_bounds


def _headers():
    return {"X-Auth-Token": API_KEY}


# football-data.org allows 10 requests/minute per key. A cold backend needs
# more than that to fill every league's slices, and going over turns into
# upstream 429s (and 500s for users). Stay under the cap by queueing calls in a
# sliding 60s window — a request waits its turn (up to MAX_WAIT_SECONDS)
# instead of failing; past that it raises and cache.py falls back to its last
# good copy. One slot of headroom is left for anything else using the key.
RATE_LIMIT = 9
WINDOW_SECONDS = 60
MAX_WAIT_SECONDS = 20
_calls: deque = deque()
_calls_lock = threading.Lock()


def _throttle() -> None:
    deadline = time.monotonic() + MAX_WAIT_SECONDS
    while True:
        with _calls_lock:
            now = time.monotonic()
            while _calls and now - _calls[0] >= WINDOW_SECONDS:
                _calls.popleft()
            if len(_calls) < RATE_LIMIT:
                _calls.append(now)
                return
            wait = WINDOW_SECONDS - (now - _calls[0])
        if time.monotonic() + wait > deadline:
            raise RuntimeError("football-data.org rate limit: queue wait too long")
        time.sleep(wait)


def _get(path: str, params: dict | None = None) -> dict:
    _throttle()
    r = http.get(f"{FOOTBALL_DATA_BASE_URL}{path}", headers=_headers(), params=params, timeout=10)
    r.raise_for_status()
    return r.json()


# Unlike the ESPN/UFC providers, this API takes one request regardless of
# window width, so "scope" here is just about trimming the response payload
# (and so the first paint), not request count. The unscoped default stays
# exactly what it's always been — the whole competition's matches, no date
# filter at all — and the scoped slices are bounded to a year either side,
# so that today + soon + later + past together still cover a full season
# (BracketView, MatchSection's Past tab and standings rely on all of it).
SEASON_DAYS = 366


# football-data.org reports knockout extra time / penalties as their own
# statuses, but the rest of the app (cache TTLs, every frontend live check)
# only knows IN_PLAY/PAUSED as "live" and FINISHED as "over" — so fold those
# in here at the boundary, like every other provider already does.
STATUS_ALIASES = {
    "LIVE": "IN_PLAY",
    "EXTRA_TIME": "IN_PLAY",
    "PENALTY_SHOOTOUT": "IN_PLAY",
    "AWARDED": "FINISHED",
}


def _normalize(data: dict) -> dict:
    for m in data.get("matches", []):
        m["status"] = STATUS_ALIASES.get(m.get("status"), m.get("status"))
    return data


def matches(code: str, scope: str = "all") -> dict:
    if scope == "all":
        return _normalize(_get(f"/competitions/{code}/matches"))
    first, last = day_bounds(scope, past=SEASON_DAYS, future=SEASON_DAYS)
    today = datetime.now(timezone.utc).date()
    params = {
        "dateFrom": (today + timedelta(days=first)).isoformat(),
        "dateTo": (today + timedelta(days=last)).isoformat(),
    }
    return _normalize(_get(f"/competitions/{code}/matches", params=params))


def standings(code: str) -> dict:
    return _get(f"/competitions/{code}/standings")


def teams(code: str) -> dict:
    return _get(f"/competitions/{code}/teams")


def team_detail(code: str, team_id: int) -> dict:
    return _get(f"/teams/{team_id}")
