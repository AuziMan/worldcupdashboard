"""Shared definition of the `?range=` slices of a league's match window.

Dashboards load a league in stages — today first, then the next two days,
then everything else (the rest of the future, and the past) — so the first
paint doesn't wait on the full window. Every provider narrows its upstream
request(s) with the same day offsets (relative to today, UTC), computed here
so the scope names mean the same thing everywhere.

"future" (= soon + later) predates the staged loading and is kept so an
already-loaded frontend bundle keeps working.
"""

VALID_RANGES = {"today", "soon", "week", "later", "past", "future"}

SOON_DAYS = 2  # "soon" is days +1..+2
# "week" is days +3..+7: the part of "later" the homepage lists. It shows 6
# *local* days ahead (HORIZON_DAYS in frontend/src/lib/homeAgenda.js), which
# can reach into a 7th UTC day. It overlaps "later"; dashboards don't use it.
WEEK_DAYS = 7

# "today" reaches back one day (UTC) as well. Slices are cut on UTC dates, so
# without this a game that kicked off at 23:30Z and is still running at 00:30Z
# lands in "past" — which polling never refetches and the homepage never asks
# for — and its live status/score freeze (or the game vanishes) mid-game. Any
# overlap with the previous day's finished games is harmless: clients merge
# matches by id. "past" starts one day earlier to stay disjoint.
TODAY_LOOKBACK_DAYS = 1


def day_bounds(scope: str, past: int, future: int) -> tuple[int, int]:
    """Inclusive (first_offset, last_offset) in days from today for `scope`,
    given how far back (`past`) and ahead (`future`) the provider's full
    window reaches. "all" is the whole window."""
    if scope == "today":
        return -min(TODAY_LOOKBACK_DAYS, past), 0
    if scope == "soon":
        return 1, min(SOON_DAYS, future)
    if scope == "week":
        return SOON_DAYS + 1, min(WEEK_DAYS, future)
    if scope == "later":
        return SOON_DAYS + 1, future
    if scope == "past":
        return -past, -(TODAY_LOOKBACK_DAYS + 1)
    if scope == "future":
        return 1, future
    return -past, future
