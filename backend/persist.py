"""Best-effort Redis (Upstash) copy of cache.py's entries, so a restart or a
Render cold start doesn't begin with an empty cache.

Why this matters: football-data.org allows only 10 requests/minute, and a cold
backend needs several to repopulate (see providers/football_data.py's
limiter). Without a persisted copy, the first users after every deploy or
15-minute sleep wait on — or fail on — that refill. With one, they get the
last good data immediately (marked stale by cache.py's normal TTL/ceiling
rules) while a fresh fetch runs.

Everything here is best-effort: no Redis configured, Redis down, a payload
that's too big — all silently degrade to "no persistence", never an error for
the request. Writes are throttled per key because Upstash's free tier caps
commands per day; persisted data is only a cold-start fallback, so being a few
minutes behind the in-memory copy costs nothing.
"""

import json
import threading
import time
from datetime import datetime

from extensions import redis_client

PREFIX = "gf:cache:"
PERSISTED_PREFIXES = ("matches_", "standings_", "teams_")
MAX_BYTES = 900_000  # Upstash's per-request size limit is ~1 MB
WRITE_EVERY_SECONDS = 15 * 60
EXPIRE_SECONDS = 24 * 60 * 60

_last_write: dict = {}
_guard = threading.Lock()


def _eligible(key: str) -> bool:
    return redis_client is not None and key.startswith(PERSISTED_PREFIXES)


def save(key: str, data, ts: datetime) -> None:
    """Persist in a background thread, at most once per WRITE_EVERY_SECONDS per key."""
    if not _eligible(key):
        return
    now = time.monotonic()
    with _guard:
        if now - _last_write.get(key, -WRITE_EVERY_SECONDS) < WRITE_EVERY_SECONDS:
            return
        _last_write[key] = now

    def _write():
        try:
            payload = json.dumps({"ts": ts.isoformat(), "data": data})
            if len(payload) <= MAX_BYTES:
                redis_client.set(PREFIX + key, payload, ex=EXPIRE_SECONDS)
        except Exception:
            pass

    threading.Thread(target=_write, daemon=True).start()


def _decode(raw):
    obj = json.loads(raw) if isinstance(raw, (str, bytes)) else raw
    return obj["data"], datetime.fromisoformat(obj["ts"])


def load_many(keys: list) -> dict:
    """{key: (data, ts)} for whichever of `keys` are persisted."""
    keys = [k for k in keys if _eligible(k)]
    if not keys:
        return {}
    found = {}
    try:
        for key, raw in zip(keys, redis_client.mget(*[PREFIX + k for k in keys])):
            if raw:
                found[key] = _decode(raw)
    except Exception:
        pass
    return found


def load(key: str):
    """Returns (data, ts) for a persisted entry, or None."""
    if not _eligible(key):
        return None
    try:
        raw = redis_client.get(PREFIX + key)
        if not raw:
            return None
        return _decode(raw)
    except Exception:
        return None
