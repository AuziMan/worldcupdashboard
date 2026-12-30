"""OpenF1 provider (api.openf1.org) — F1's near-real-time data source: every
session of a race weekend (practice, qualifying, sprint, race — not just the
race), driver rosters, and live/final classification. Free, no auth, and
—unlike every other provider in this app— actually built for real-time
polling: position data updates every few seconds during a live session. That
means session_detail() is deliberately NOT run through cache.py's shared
60s TTL (see routes/f1.py) — a stale cache would defeat the point of using it.

Two ESPN-style "one big call" endpoints cover almost everything:
  - GET /meetings?year=<Y> — one row per Grand Prix weekend (+ pre-season
    testing, filtered out below — it isn't a championship race weekend).
  - GET /sessions?year=<Y> — one row per session across the whole season
    (Practice 1/2/3, Sprint Qualifying, Sprint, Qualifying, Race). Joining
    these two in Python (by meeting_key) builds the full season schedule in
    exactly two upstream calls — no per-meeting fan-out needed.
Per-session detail (driver roster + results) is fetched lazily, only for
the one session a user actually opens (session_detail()), the same
on-demand pattern this app already uses for team squads/rosters elsewhere:
  - GET /drivers?session_key=<K> — that session's entry list, with team
    name/colour and a headshot URL already embedded (no CDN-guessing needed,
    unlike ESPN's F1 feed).
  - GET /session_result?session_key=<K> — official classification once one
    exists (position, points, gap_to_leader, dnf/dns/dsq). 404s (returned as
    an empty list by _get(), not an error) until the session is final.
  - GET /position?session_key=<K> — full position-change history for the
    session; while a session is live (no session_result yet) this is reduced
    to each driver's single latest row, i.e. the current running order.

Championship standings (cumulative points across the season) are NOT
covered here — OpenF1 has no such endpoint, only per-session results — so
providers/f1.py still serves standings() from ESPN, which does have one.
This provider only owns the schedule/session/live-position side.
"""

import threading
import time
import unicodedata
from datetime import datetime, timedelta, timezone

import requests

from providers import http
from scopes import day_bounds

OPENF1_BASE_URL = "https://api.openf1.org/v1"


_RATE_LIMIT_RETRIES = 2


def _get(path: str, **params):
    for attempt in range(_RATE_LIMIT_RETRIES + 1):
        r = http.get(f"{OPENF1_BASE_URL}{path}", params=params, timeout=10)
        if r.status_code != 429 or attempt == _RATE_LIMIT_RETRIES:
            break
        # OpenF1 allows 3 requests/second, and loading two seasons takes 4.
        # It says how long to wait (1s in practice); capped so a longer
        # limit fails here instead of holding up the request.
        try:
            wait = float(r.headers.get("Retry-After", 1))
        except ValueError:
            wait = 1
        time.sleep(min(wait, 2))
    if r.status_code == 404:
        # OpenF1 404s (with a {"detail": "No results found."} body) instead
        # of returning an empty list for a session with no data yet — e.g.
        # session_result/position for a session that hasn't started.
        return []
    r.raise_for_status()
    return r.json()


def _status(session: dict) -> str:
    if session.get("is_cancelled"):
        return "CANCELLED"
    now = datetime.now(timezone.utc)
    start = datetime.fromisoformat(session["date_start"])
    end_raw = session.get("date_end")
    end = datetime.fromisoformat(end_raw) if end_raw else None
    if now < start:
        return "SCHEDULED"
    if end and now > end:
        return "FINISHED"
    return "IN_PLAY"


# Raw (meetings, sessions) per year. Every slice of every season comes from
# the same two calls, so they're shared here rather than repeated per scope:
# OpenF1 rate-limits, and a session's live/finished status is computed from
# the clock in _status(), so a slightly old schedule is never a stale status.
_season_cache: dict = {}
_season_lock = threading.Lock()
_SEASON_TTL_CURRENT = timedelta(minutes=10)  # cancellations, time changes
_SEASON_TTL_OTHER = timedelta(hours=6)


def _season(year: int) -> tuple[list, list]:
    """(race meetings, sessions) for one year. If a refresh fails, the last
    good copy is used; raises only when there isn't one."""
    with _season_lock:
        now = datetime.now(timezone.utc)
        ttl = _SEASON_TTL_CURRENT if year == now.year else _SEASON_TTL_OTHER
        entry = _season_cache.get(year)
        if entry and now - entry["ts"] < ttl:
            return entry["data"]
        try:
            meetings = [
                m for m in _get("/meetings", year=year)
                if "Testing" not in (m.get("meeting_name") or "")
            ]
            sessions = _get("/sessions", year=year)
        except requests.exceptions.RequestException:
            if entry:
                return entry["data"]
            raise
        _season_cache[year] = {"data": (meetings, sessions), "ts": now}
        return meetings, sessions


def _season_years(now: datetime) -> list[int]:
    """Seasons to show. The F1 season runs March to December, so around the
    new year one calendar year alone would be either all finished or missing
    every result: add next season from October, keep last season to March."""
    if now.month >= 10:
        return [now.year, now.year + 1]
    if now.month <= 3:
        return [now.year - 1, now.year]
    return [now.year]


def matches(scope: str = "all") -> dict:
    now = datetime.now(timezone.utc)
    meetings, sessions = [], []
    partial = False
    for year in _season_years(now):
        try:
            year_meetings, year_sessions = _season(year)
        except requests.exceptions.RequestException:
            if year == now.year:
                raise
            # The neighbouring season is an extra: show this one without it,
            # flagged so cache.py retries soon.
            partial = True
            continue
        meetings += year_meetings
        sessions += year_sessions
    meetings_by_key = {m["meeting_key"]: m for m in meetings}

    # Championship round numbers: cancelled weekends don't count as one.
    rounds, per_season = {}, {}
    for m in sorted(meetings, key=lambda m: m.get("date_start") or ""):
        if not m.get("is_cancelled"):
            per_season[m["year"]] = per_season.get(m["year"], 0) + 1
            rounds[m["meeting_key"]] = per_season[m["year"]]

    results = []
    for s in sessions:
        meeting = meetings_by_key.get(s.get("meeting_key"))
        if not meeting:
            continue
        results.append({
            "id": s["session_key"],
            "meetingKey": meeting["meeting_key"],
            "meetingName": meeting.get("meeting_name"),
            "season": meeting.get("year"),
            "round": rounds.get(meeting["meeting_key"]),
            "location": meeting.get("location"),
            "country": meeting.get("country_name"),
            "countryFlag": meeting.get("country_flag"),
            "circuitImage": meeting.get("circuit_image"),
            "session": s.get("session_name"),
            "sessionType": s.get("session_type"),
            "utcDate": s.get("date_start"),
            "endDate": s.get("date_end"),
            "status": _status(s),
        })

    results.sort(key=lambda m: m["utcDate"] or "")

    # Unlike ESPN/UFC/MLB, a whole season comes from 2 calls regardless of
    # scope, so every slice is just a post-fetch filter here — no
    # request-count win, just a smaller payload. Unbounded either side: the
    # window is whole seasons (_season_years), not a fixed number of days.
    if scope != "all":
        today = now.date()
        first, last = day_bounds(scope, past=10**4, future=10**4)
        def in_scope(m):
            delta = (datetime.fromisoformat(m["utcDate"]).date() - today).days
            return first <= delta <= last
        results = [m for m in results if m["utcDate"] and in_scope(m)]

    data = {"matches": results}
    if partial:
        data["partial"] = True
    return data


def _driver_lookup(session_key) -> dict:
    drivers = _get("/drivers", session_key=session_key)
    return {
        d["driver_number"]: {
            "number": d.get("driver_number"),
            "name": d.get("full_name"),
            "shortName": d.get("name_acronym"),
            "team": d.get("team_name"),
            "teamColor": d.get("team_colour"),
            "photo": d.get("headshot_url"),
        }
        for d in drivers
    }


def _latest_positions(session_key) -> list:
    rows = _get("/position", session_key=session_key)
    latest = {}
    for row in rows:
        num = row.get("driver_number")
        if num not in latest or row.get("date", "") > latest[num].get("date", ""):
            latest[num] = row
    return sorted(latest.values(), key=lambda r: r.get("position") or 999)


def _gap(raw):
    """Qualifying reports one gap per segment ([Q1, Q2, Q3], null for those a
    driver didn't reach) instead of a single value: use the last one set."""
    if isinstance(raw, list):
        return next((g for g in reversed(raw) if g is not None), None)
    return raw


def session_detail(session_key) -> dict:
    drivers = _driver_lookup(session_key)
    result_rows = _get("/session_result", session_key=session_key)

    if result_rows:
        # Stable sort: DNF/DNS/DSQ rows carry position=None and keep OpenF1's
        # own relative order (already sensible — most-laps-completed first).
        result_rows = sorted(result_rows, key=lambda r: (r.get("position") is None, r.get("position") or 0))
        results = [
            {
                "position": r.get("position"),
                "driver": drivers.get(r.get("driver_number"), {"number": r.get("driver_number")}),
                "points": r.get("points"),
                "gap": _gap(r.get("gap_to_leader")),
                "dnf": bool(r.get("dnf")),
                "dns": bool(r.get("dns")),
                "dsq": bool(r.get("dsq")),
            }
            for r in result_rows
        ]
        return {"results": results, "final": True}

    positions = _latest_positions(session_key)
    if positions:
        results = [
            {"position": p.get("position"), "driver": drivers.get(p.get("driver_number"), {"number": p.get("driver_number")})}
            for p in positions
        ]
        return {"results": results, "final": False}

    # Session hasn't started yet (or OpenF1 has nothing for it) — fall back
    # to a plain entry list, ordered by car number, with no position.
    entry_list = [
        {"position": None, "driver": d}
        for d in sorted(drivers.values(), key=lambda d: d.get("number") or 0)
    ]
    return {"results": entry_list, "final": False}


def normalize_name(name: str) -> str:
    """Case/accent-insensitive join key — OpenF1 gives 'Nico HULKENBERG',
    ESPN gives 'Nico Hülkenberg'; this reduces both to 'nico hulkenberg' so
    driver_photos() below can be joined onto ESPN's standings rows by name."""
    stripped = unicodedata.normalize("NFKD", name or "").encode("ascii", "ignore").decode()
    return stripped.lower().strip()


_photo_cache: dict = {"data": None, "ts": None}
_PHOTO_CACHE_TTL = timedelta(hours=6)


def driver_photos() -> dict:
    """Real, always-populated headshot URLs (name -> URL) for the current
    grid, used by providers/f1.py to replace ESPN's own headshot links for
    its standings rows — those are guessed CDN paths ("{id}.png" under
    ESPN_headshots) that 404 for any driver ESPN hasn't uploaded a photo
    for, which in practice is most of the newer/rookie drivers (confirmed
    by hand: 8 of 23 on the current grid 404). OpenF1's /drivers headshots
    (sourced from Formula1.com) don't have that gap.

    One session's roster can miss a driver who only raced part of the
    season (an injury substitution, a mid-year seat change), so this merges
    across the last few Race sessions rather than trusting just the latest
    one — cheap (a handful of calls) and photos don't change race to race,
    so a union is all that's needed, not the single "current" answer.

    Cached here for 6 hours (separately from cache.py's 60s shared TTL,
    which governs standings_f1 as a whole): this function's own docstring
    already establishes photos don't change race to race, yet it was being
    re-fetched (up to 4 OpenF1 calls: one /sessions + up to three /drivers)
    every single time standings_f1 expired — i.e. every 60s under active
    polling. That was enough sustained load to get this app's IP rate-limited
    by OpenF1 (429), which providers/f1.py's standings() used to let take
    down the entire standings response instead of just the photos.
    """
    now = datetime.now(timezone.utc)
    if _photo_cache["data"] is not None and now - _photo_cache["ts"] < _PHOTO_CACHE_TTL:
        return _photo_cache["data"]

    def past_races(year):
        return [
            s for s in _season(year)[1]
            if s.get("session_type") == "Race"
            and not s.get("is_cancelled")
            and datetime.fromisoformat(s["date_start"]) <= now
        ]

    # Before the season's first few races, last season's are the only source.
    races = past_races(now.year)
    if len(races) < 3:
        races += past_races(now.year - 1)
    races.sort(key=lambda s: s["date_start"], reverse=True)

    photos = {}
    for session in races[:3]:
        for d in _get("/drivers", session_key=session["session_key"]):
            key = normalize_name(d.get("full_name"))
            if key and d.get("headshot_url") and key not in photos:
                photos[key] = d["headshot_url"]

    _photo_cache["data"] = photos
    _photo_cache["ts"] = now
    return photos
