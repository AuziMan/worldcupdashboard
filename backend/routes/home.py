"""/api/home: every league's games for the homepage, in one response.

Served only from memory, whatever its age; it never fetches upstream, so it
never waits. refresher.py keeps the data current. Each league says how old its
data is (`age`, seconds), and the frontend must not present old data as live
(see hooks/useLiveFeed.js).
"""

from datetime import datetime, timezone

from flask import Blueprint, jsonify

import cache
import refresher
from config import HOME_LEAGUES, HOME_REFRESH

bp = Blueprint("home", __name__)

TEAM_FIELDS = ("id", "name", "shortName", "crest")


def _slim(match: dict) -> dict:
    """Only what the homepage reads. football-data.org matches carry referees,
    competition and area details that made them about 1 KB each. UFC fights
    and F1 sessions have their own small shapes and pass through."""
    if "homeTeam" not in match:
        return match
    full_time = (match.get("score") or {}).get("fullTime") or {}
    return {
        **{k: match.get(k) for k in ("id", "utcDate", "status", "minute", "period")},
        **{side: {k: (match.get(side) or {}).get(k) for k in TEAM_FIELDS} for side in ("homeTeam", "awayTeam")},
        "score": {"fullTime": {"home": full_time.get("home"), "away": full_time.get("away")}},
    }


@bp.route("/api/home")
def home():
    refresher.note_visit()
    now = datetime.now(timezone.utc)
    leagues, pending = {}, []
    for league in HOME_LEAGUES:
        today = cache.peek(refresher.key_for(league, "today"))
        if today is None:
            # Not fetched yet since the server started. A league whose fetch
            # failed is left out of both, so the page doesn't wait on it.
            if not refresher.has_failed(refresher.key_for(league, "today")):
                pending.append(league)
            continue
        by_id = {}
        # Reversed so "today", the freshest slice, wins any overlap.
        for scope in reversed(HOME_REFRESH):
            entry = cache.peek(refresher.key_for(league, scope))
            for match in (entry[0].get("matches", []) if entry else []):
                by_id[match["id"]] = _slim(match)
        leagues[league] = {
            "age": round((now - today[1]).total_seconds()),
            "matches": list(by_id.values()),
        }
    return jsonify({"leagues": leagues, "pending": pending})
