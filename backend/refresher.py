"""Keeps the homepage's data warm so no visitor waits on an upstream API.

One background thread refreshes one slice of one league at a time (see
HOME_REFRESH in config.py). Before this, visits triggered the refreshes: after
10 quiet minutes the first visitor waited 12s for today's games, and ~20
simultaneous refreshes starved Render's 0.1 CPU for everyone else.

This is deliberately not the boot-time warm-up that was reverted (CLAUDE.md,
"Known limitations"), which fetched every league at once, including the long
"later" slices. This never fetches two leagues at once, never touches
"later"/"past", and starts only after the server is answering requests.
"""

import threading
import time
from datetime import datetime, timedelta, timezone

import cache
from config import HOME_LEAGUES, HOME_REFRESH, HOME_REFRESH_ALWAYS
from sports import registry

# Extra time a refreshed entry counts as fresh past its next scheduled refresh.
GRACE = timedelta(seconds=60)
PAUSE_SECONDS = 0.2  # between fetches, so visitors' requests get the CPU
RETRY_SECONDS = 15  # after a failure; doubles up to the maximum
MAX_RETRY_SECONDS = 300
ACTIVE_SECONDS = 150  # with HOME_REFRESH_ALWAYS off: keep going this long after a visit

_thread = None
_guard = threading.Lock()
_last_visit = 0.0
_failures: dict = {}  # key -> (consecutive failures, monotonic time to retry at)


def key_for(league: str, scope: str) -> str:
    return f"matches_{league}_{scope}"


def note_visit() -> None:
    global _last_visit
    _last_visit = time.monotonic()


def has_failed(key: str) -> bool:
    return key in _failures


def ensure_started() -> None:
    global _thread
    if _thread is not None and _thread.is_alive():
        return
    with _guard:
        if _thread is None or not _thread.is_alive():
            _thread = threading.Thread(target=_run, name="home-refresher", daemon=True)
            _thread.start()


def _next_due():
    """(league, scope) to refresh now, or None. All of "today" comes before
    any of "soon", then "week"; within a slice, missing first, then oldest."""
    now, mono = datetime.now(timezone.utc), time.monotonic()
    for scope, interval in HOME_REFRESH.items():
        due = []
        for league in HOME_LEAGUES:
            key = key_for(league, scope)
            if mono < _failures.get(key, (0, 0))[1]:
                continue
            entry = cache.peek(key)
            age = now - entry[1] if entry else timedelta.max
            if age >= interval:
                due.append((age, league))
        if due:
            return max(due, key=lambda d: d[0])[1], scope
    return None


def _refresh(league: str, scope: str) -> None:
    key = key_for(league, scope)
    try:
        ok = cache.refresh(key, lambda: registry.fetch_matches(league, scope), HOME_REFRESH[scope] + GRACE)
    except Exception as e:
        print(f"refresher: {key} failed: {type(e).__name__}", flush=True)
        ok = False
    if ok:
        _failures.pop(key, None)
        return
    count = _failures.get(key, (0, 0))[0] + 1
    wait = min(RETRY_SECONDS * 2 ** min(count - 1, 10), MAX_RETRY_SECONDS)
    _failures[key] = (count, time.monotonic() + wait)


def _run() -> None:
    cache.prime([key_for(league, scope) for scope in HOME_REFRESH for league in HOME_LEAGUES])
    while True:
        try:
            wanted = HOME_REFRESH_ALWAYS or time.monotonic() - _last_visit < ACTIVE_SECONDS
            due = _next_due() if wanted else None
            if due:
                _refresh(*due)
            time.sleep(PAUSE_SECONDS if due else 1)
        except Exception as e:  # never let one surprise stop all refreshing
            print(f"refresher: {type(e).__name__}: {e}", flush=True)
            time.sleep(5)
