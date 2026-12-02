"""League-scoped data routes, shared by every sport: /api/<league>/matches,
/standings, /teams, /teams/<team_id>. Unknown league key -> 404. Dispatch to
the right provider happens in sports/registry.py.
"""

from flask import Blueprint, jsonify, request

from cache import cached
from scopes import VALID_RANGES
from sports import registry

bp = Blueprint("leagues", __name__)

LIVE_STATUSES = ("IN_PLAY", "PAUSED")


def _serve(key, fetch):
    """cached() or, if upstream failed and there's no usable cached copy, a
    clean 503 JSON error (instead of an HTML 500 stack trace)."""
    try:
        return jsonify(cached(key, fetch))
    except Exception:
        return jsonify({"error": "Upstream data temporarily unavailable"}), 503

# `range` lets a caller ask for a slice of the full window instead of
# everything at once, so dashboards (hooks/useLeagueData.js etc.) and the
# homepage (hooks/useLiveFeed.js) can paint today's games first, then the
# next two days, then the rest. See scopes.py for what each slice covers;
# the unscoped default is still the whole window.


@bp.route("/api/<league>/matches")
def matches(league):
    if not registry.known_league(league):
        return jsonify({"error": "Unknown league"}), 404
    scope = request.args.get("range", "all")
    if scope != "all" and scope not in VALID_RANGES:
        return jsonify({"error": "Invalid range"}), 400
    cache_key = f"matches_{league}" if scope == "all" else f"matches_{league}_{scope}"
    return _serve(cache_key, lambda: registry.fetch_matches(league, scope))


@bp.route("/api/<league>/standings")
def standings(league):
    if not registry.known_league(league):
        return jsonify({"error": "Unknown league"}), 404
    return _serve(f"standings_{league}", lambda: registry.fetch_standings(league))


@bp.route("/api/<league>/teams")
def teams(league):
    if not registry.known_league(league):
        return jsonify({"error": "Unknown league"}), 404
    return _serve(f"teams_{league}", lambda: registry.fetch_teams(league))


@bp.route("/api/<league>/teams/<team_id>")
def team_detail(league, team_id):
    if not registry.known_league(league):
        return jsonify({"error": "Unknown league"}), 404
    # Every provider's team id is numeric (football-data.org, ESPN, MLB Stats
    # API alike) — reject anything else before it reaches cache.cached() or a
    # provider's URL-building. This closes two things at once: an attacker
    # feeding arbitrary strings here can no longer grow the cache with
    # unbounded distinct keys, and stray characters (e.g. "?", "#") can no
    # longer ride along into the upstream request URL.
    if not team_id.isdigit():
        return jsonify({"error": "Invalid team id"}), 404
    return _serve(f"team_{league}_{team_id}", lambda: registry.fetch_team_detail(league, team_id))


@bp.route("/api/live")
def live():
    """How many games are live right now in each requested league, e.g.
    /api/live?leagues=epl,laliga -> {"live": {"epl": 4, "laliga": 1}}. Reads the
    same cached "today" slice the dashboards poll, so it costs no extra
    upstream requests. A league whose data is unavailable is left out (unknown),
    not reported as 0."""
    requested = [k for k in request.args.get("leagues", "").split(",") if k][:10]
    counts = {}
    for league in requested:
        if not registry.known_league(league):
            continue
        try:
            data = cached(f"matches_{league}_today", lambda l=league: registry.fetch_matches(l, "today"))
        except Exception:
            continue
        counts[league] = sum(1 for m in data.get("matches", []) if m.get("status") in LIVE_STATUSES)
    return jsonify({"live": counts})
