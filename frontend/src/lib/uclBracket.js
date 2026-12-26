// Pure logic behind components/ChampionsLeagueBracket.jsx: turning
// football-data.org's individual games into two-legged ties, and the ties into
// bracket slots.

const LEGS = { PLAYOFFS: 2, LAST_16: 2, QUARTER_FINALS: 2, SEMI_FINALS: 2, FINAL: 1 }
const SLOTS = { LAST_16: 8, QUARTER_FINALS: 4, SEMI_FINALS: 2, FINAL: 1 }
const BRACKET_STAGES = Object.keys(SLOTS)

const isLive = m => m.status === 'IN_PLAY' || m.status === 'LIVE' || m.status === 'PAUSED'
const isOver = m => m.status === 'FINISHED' || m.status === 'AWARDED'
const teamIds = tie => [tie.homeTeam?.id, tie.awayTeam?.id].filter(Boolean)
const shareTeam = (a, b) => teamIds(a).some(id => teamIds(b).includes(id))

export function currentSeasonOnly(data) {
  if (!data?.matches?.length) return data
  const startOf = m => m.season?.startDate || ''
  const latest = data.matches.reduce((max, m) => (startOf(m) > max ? startOf(m) : max), '')
  return { ...data, matches: data.matches.filter(m => startOf(m) === latest) }
}

export function hasKnockout(data) {
  return Boolean(data?.matches?.some(m => LEGS[m.stage]))
}

// Goals `teamId` scored in a game, shootout excluded: football-data.org's
// fullTime adds the penalties in (a 1-1 won 4-3 on penalties is "5-4").
function goals(match, teamId) {
  const side = match.homeTeam?.id === teamId ? 'home' : 'away'
  const total = match.score?.fullTime?.[side]
  return total == null ? null : total - (match.score?.penalties?.[side] ?? 0)
}

function penaltiesFor(match, teamId) {
  return match.score?.penalties?.[match.homeTeam?.id === teamId ? 'home' : 'away'] ?? null
}

function buildTie(stage, games) {
  const legs = [...games].sort((a, b) => new Date(a.utcDate) - new Date(b.utcDate))
  const { homeTeam, awayTeam } = legs[0]
  return {
    id: Math.min(...legs.map(m => m.id)),
    stage,
    homeTeam,
    awayTeam,
    legs,
    legCount: LEGS[stage],
    isLive: legs.some(isLive),
  }
}

// One tie per pair of teams. A game with neither team known yet says nothing
// about the bracket, so it's left out and its slot shows as TBD.
export function buildTies(matches, stage) {
  const byPair = new Map()
  for (const m of matches) {
    if (m.stage !== stage || m.status === 'CANCELLED') continue
    const ids = teamIds(m)
    if (!ids.length) continue
    const key = ids.sort((a, b) => a - b).join('-')
    byPair.set(key, [...(byPair.get(key) || []), m])
  }
  return [...byPair.values()].map(games => buildTie(stage, games)).sort((a, b) => a.id - b.id)
}

// The score of a tie counting only `legs` (the ones whose score may be shown).
// Totals stay null unless every leg that has kicked off is counted: a partial
// sum would read as the aggregate.
export function tieScore(tie, legs = tie.legs) {
  const home = tie.homeTeam?.id
  const away = tie.awayTeam?.id
  const perLeg = tie.legs.map(leg => {
    const started = isLive(leg) || isOver(leg)
    return started && legs.includes(leg) ? { home: goals(leg, home), away: goals(leg, away) } : null
  })
  const started = tie.legs.filter(leg => isLive(leg) || isOver(leg))
  // football-data.org numbers the legs as matchdays 1 and 2. Leg 2 without
  // leg 1 means the older games haven't loaded yet.
  const missingFirstLeg = tie.legCount === 2 && tie.legs.length === 1 && tie.legs[0].matchday === 2
  const counted = perLeg.filter(s => s && s.home != null && s.away != null)
  if (!counted.length || counted.length !== started.length || missingFirstLeg) {
    return { perLeg, total: null, penalties: null, winner: null }
  }

  const total = {
    home: counted.reduce((sum, s) => sum + s.home, 0),
    away: counted.reduce((sum, s) => sum + s.away, 0),
  }
  const last = tie.legs[tie.legs.length - 1]
  const pens = { home: penaltiesFor(last, home), away: penaltiesFor(last, away) }
  const penalties = pens.home != null && pens.away != null ? pens : null
  const decided = tie.legs.length === tie.legCount && tie.legs.every(isOver)
  let winner = null
  if (decided) {
    const margin = total.home - total.away || (penalties ? penalties.home - penalties.away : 0)
    winner = margin > 0 ? 'home' : margin < 0 ? 'away' : null
  }
  return { perLeg, total, penalties, winner }
}

// Fill a round's slots so each tie sits beside the next-round tie it feeds
// (slots 2i and 2i+1 feed slot i). Ties whose next round isn't known yet keep
// id order in whatever slots are left.
function placeRound(ties, nextSlots, count) {
  const slots = Array(count).fill(null)
  const placed = new Set()
  nextSlots?.forEach((next, i) => {
    if (!next) return
    ties.filter(t => shareTeam(t, next)).slice(0, 2).forEach((tie, n) => {
      slots[i * 2 + n] = tie
      placed.add(tie)
    })
  })
  for (const tie of ties) {
    if (placed.has(tie)) continue
    const free = slots.indexOf(null)
    if (free !== -1) slots[free] = tie
  }
  return slots
}

export function buildBracket(matches) {
  const slotsByStage = {}
  let next = null
  for (const stage of [...BRACKET_STAGES].reverse()) {
    next = placeRound(buildTies(matches, stage), next, SLOTS[stage])
    slotsByStage[stage] = next
  }

  const rounds = BRACKET_STAGES.map((stage, idx) => {
    const slots = slotsByStage[stage]
    const following = slotsByStage[BRACKET_STAGES[idx + 1]]
    // Until the next round's teams are known, which ties meet is a guess, so
    // no lines are drawn between them.
    const unlinked = Boolean(following) &&
      slots.some((tie, i) => tie && !(following[i >> 1] && shareTeam(tie, following[i >> 1])))
    return { stage, slots, unlinked }
  })

  // Each play-off winner joins one round-of-16 tie: list them in that order.
  const last16 = slotsByStage.LAST_16
  const position = tie => {
    const i = last16.findIndex(t => t && shareTeam(t, tie))
    return i === -1 ? last16.length : i
  }
  const playoffs = buildTies(matches, 'PLAYOFFS').sort((a, b) => position(a) - position(b) || a.id - b.id)
  return { playoffs, rounds }
}
