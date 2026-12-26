"""In-memory response cache shared by every league/sport. Keyed per
league+resource (e.g. "matches_mls"), TTL depends on whether the cached
matches payload has anything currently live.

Bounded to MAX_ENTRIES (evicting the least-recently-used key) rather than
growing forever: most keys are drawn from a small fixed set (matches_<league>,
standings_<league>, teams_<league> for ~7 leagues), but team_<league>_<id>
keys are seeded from a client-supplied path segment
(routes/leagues.py's /api/<league>/teams/<team_id>) with no fixed universe —
without a cap, hammering that endpoint with unique junk IDs would grow this
dict without bound until the process runs out of memory.
"""

import threading
from collections import OrderedDict
from datetime import datetime, timezone

import persist
from config import (
    CACHE_MAX_STALE,
    CACHE_MAX_STALE_LIVE,
    CACHE_TTL_BULK,
    CACHE_TTL_DEFAULT,
    CACHE_TTL_LATER,
    CACHE_TTL_LIVE,
    CACHE_TTL_PARTIAL,
    CACHE_TTL_PAST,
)

MAX_ENTRIES = 500

# OrderedDict so eviction can be true LRU: cached() moves a key to the end on
# every read *and* write, so popitem(last=False) always drops the entry that
# has gone longest untouched, not just the oldest-inserted one.
_cache: OrderedDict = OrderedDict()

# Locks so concurrent requests for the same cold key serialize onto one fetch
# instead of each independently calling fetch() — several requests landing in
# the same cache-miss window for e.g. matches_ncaaf each fired off their own
# 91-request ESPN burst (see providers/espn.py's matches()), enough
# concurrent load on Render's free tier to starve unrelated endpoints.
#
# Keys drawn from a small fixed universe (league and scope are validated
# before cached() is called) get their own exact lock. A shared stripe lock
# for those would let one slow cold fetch (e.g. UFC's 178-request "later"
# slice) block an unrelated cheap one (NFL's "today") that happened to hash
# to the same stripe. Everything else — team_<league>_<id>, seeded from a
# client-supplied path segment with no fixed universe — still uses a fixed
# stripe count so this can't grow without bound, as with MAX_ENTRIES above.
_LOCK_STRIPES = 32
_locks = [threading.Lock() for _ in range(_LOCK_STRIPES)]
_key_locks: dict = {}
_key_locks_guard = threading.Lock()
# Heavy, slow-moving upstream payloads (see CACHE_TTL_BULK in config.py).
_BULK_KEYS = ("standings_ncaam", "teams_ncaam")
_BOUNDED_PREFIXES = ("matches_", "standings_", "teams_")


def _lock_for(key: str) -> threading.Lock:
    if key.startswith(_BOUNDED_PREFIXES):
        with _key_locks_guard:
            return _key_locks.setdefault(key, threading.Lock())
    return _locks[hash(key) % _LOCK_STRIPES]


def _has_live_matches(data: dict) -> bool:
    return any(
        m.get("status") in ("IN_PLAY", "PAUSED")
        for m in data.get("matches", [])
    )


def _ttl(key: str, entry: dict):
    """How long an entry stays fresh. Today/soon (and anything live) refresh
    on the short default; later/past slices barely change, so they get much
    longer. A partial response (an upstream day failed) is re-tried quickly.
    Entries kept up to date by refresher.py carry their own TTL, so a visitor
    landing between two scheduled refreshes doesn't start a duplicate one."""
    data = entry["data"]
    if data.get("partial"):
        return CACHE_TTL_PARTIAL
    if entry.get("ttl"):
        return entry["ttl"]
    if key.startswith("matches_"):
        if _has_live_matches(data):
            return CACHE_TTL_LIVE
        if key.endswith("_past"):
            return CACHE_TTL_PAST
        if key.endswith("_later"):
            return CACHE_TTL_LATER
    if key in _BULK_KEYS:
        return CACHE_TTL_BULK
    return CACHE_TTL_DEFAULT


def _fresh(key: str):
    """Returns the cached entry's data if it's still within TTL, else None."""
    now = datetime.now(timezone.utc)
    entry = _cache.get(key)
    if entry and now - entry["ts"] < _ttl(key, entry):
        _cache.move_to_end(key)
        return entry["data"]
    return None


def _too_stale(key: str, entry: dict) -> bool:
    """True if a matches entry is past the hard staleness ceiling and must
    not be served even while a background refresh runs. Only the unscoped/
    today/soon matches keys are capped — standings/teams/rosters, and the
    later/past slices, change slowly and stale is harmless."""
    if not key.startswith("matches_") or key.endswith(("_later", "_past")):
        return False
    ceiling = CACHE_MAX_STALE_LIVE if _has_live_matches(entry["data"]) else CACHE_MAX_STALE
    return datetime.now(timezone.utc) - entry["ts"] > ceiling


def _store(key: str, data, ttl=None) -> None:
    ts = datetime.now(timezone.utc)
    _cache[key] = {"data": data, "ts": ts, "ttl": ttl}
    persist.save(key, data, ts)
    _cache.move_to_end(key)
    while len(_cache) > MAX_ENTRIES:
        _cache.popitem(last=False)


# Keys with a background refresh currently in flight — guards against two
# expired-but-still-serving-stale requests both spawning their own refresh
# thread for the same key (see cached() below).
_refreshing: set = set()
_refreshing_guard = threading.Lock()


def _background_refresh(key: str, fetch) -> None:
    try:
        data = fetch()
        with _lock_for(key):
            _store(key, data)
    except Exception:
        # Upstream is still failing/slow — keep serving the stale entry
        # already in _cache; the next request past TTL will try again.
        pass
    finally:
        with _refreshing_guard:
            _refreshing.discard(key)


def _hydrate(key: str) -> None:
    """Cold in-memory key: seed it from the persisted copy (persist.py), if
    any, keeping its original timestamp so the normal TTL and staleness
    ceiling still decide how far it can be trusted."""
    if key in _cache:
        return
    loaded = persist.load(key)
    if loaded is None:
        return
    data, ts = loaded
    with _lock_for(key):
        if key not in _cache:
            _cache[key] = {"data": data, "ts": ts}
            _cache.move_to_end(key)
            while len(_cache) > MAX_ENTRIES:
                _cache.popitem(last=False)


def cached(key: str, fetch):
    data = _fresh(key)
    if data is not None:
        return data

    _hydrate(key)
    data = _fresh(key)
    if data is not None:
        return data

    entry = _cache.get(key)
    if entry is not None and not _too_stale(key, entry):
        # Stale, but something to serve: hand back the old data immediately
        # and refresh in the background instead of making this request (and
        # every other one that lands before the refresh finishes) block on a
        # slow upstream fetch — some of ESPN's leagues legitimately take
        # 30+s per fetch (see providers/espn.py), which made every request
        # landing right after a 60s TTL expiry sit waiting that whole time.
        # Only the very first request for a key (nothing cached yet at all,
        # e.g. right after a deploy) still has to wait — see the cold path
        # below.
        with _refreshing_guard:
            already_refreshing = key in _refreshing
            if not already_refreshing:
                _refreshing.add(key)
        if not already_refreshing:
            threading.Thread(
                target=_background_refresh, args=(key, fetch), daemon=True
            ).start()
        return entry["data"]

    # Truly cold (or past the staleness ceiling) — nothing safe to serve, so
    # this one request has to wait.
    with _lock_for(key):
        # Re-check after acquiring the lock — another thread may have already
        # populated this key while this one was waiting on it.
        data = _fresh(key)
        if data is not None:
            return data
        try:
            data = fetch()
        except Exception:
            # Upstream failed. An over-ceiling entry with no live games is
            # still better than an error; one claiming a live game is not.
            stale = _cache.get(key)
            if stale is not None and not _has_live_matches(stale["data"]):
                # Flagged so the frontend doesn't count this as a fresh
                # fetch: it keeps its own "last updated" time and shows the
                # stale-data banner once that gets old (hooks/useStale.js).
                return {**stale["data"], "stale": True, "asOf": stale["ts"].isoformat()}
            raise
        _store(key, data)
        return data


def peek(key: str):
    """(data, ts) for whatever is in memory, however old, or None. Never
    fetches and never blocks."""
    entry = _cache.get(key)
    return (entry["data"], entry["ts"]) if entry else None


def refresh(key: str, fetch, ttl) -> bool:
    """Fetch `key` now and store it with its own TTL (refresher.py). Holds the
    key's lock, so a visitor who needs this same cold key waits for this fetch
    rather than starting a second one. Raises if the fetch does. Returns False
    if the result was incomplete and the existing entry was kept instead."""
    with _lock_for(key):
        data = fetch()
        if data.get("partial") and key in _cache:
            return False
        _store(key, data, ttl)
        return True


def prime(keys) -> None:
    """Seed missing keys from the persisted copies, in one Redis request."""
    for key, (data, ts) in persist.load_many([k for k in keys if k not in _cache]).items():
        with _lock_for(key):
            _cache.setdefault(key, {"data": data, "ts": ts})


def clear():
    _cache.clear()


def snapshot() -> dict:
    """Per-key cache state for /api/status."""
    now = datetime.now(timezone.utc)
    info = {}
    for key, entry in _cache.items():
        live = key.startswith("matches_") and _has_live_matches(entry["data"])
        last = entry["ts"]
        next_refresh = last + _ttl(key, entry)
        info[key] = {
            "last_updated": last.isoformat(),
            "next_update": next_refresh.isoformat(),
            "stale": now > next_refresh,
            "live_mode": live,
        }
    return info
