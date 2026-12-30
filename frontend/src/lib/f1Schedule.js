// Pure helpers over F1's flat session list (one entry per practice/
// qualifying/sprint/race), shared by the Races and Calendar tabs.

const isCancelled = s => s.status === 'CANCELLED'
const byStart = (a, b) => new Date(a.utcDate) - new Date(b.utcDate)

export function groupByMeeting(sessions) {
  const groups = new Map()
  for (const s of sessions) {
    if (!groups.has(s.meetingKey)) {
      groups.set(s.meetingKey, {
        meetingKey: s.meetingKey,
        meetingName: s.meetingName,
        // Responses cached before `season` existed don't carry it.
        season: s.season ?? new Date(s.utcDate).getUTCFullYear(),
        round: s.round,
        location: s.location,
        country: s.country,
        countryFlag: s.countryFlag,
        circuitImage: s.circuitImage,
        sessions: [],
      })
    }
    groups.get(s.meetingKey).sessions.push(s)
  }
  for (const group of groups.values()) group.sessions.sort(byStart)
  return [...groups.values()]
}

export function meetingStatus(group) {
  if (group.sessions.some(s => s.status === 'IN_PLAY')) return 'live'
  if (group.sessions.every(isCancelled)) return 'cancelled'
  if (group.sessions.every(s => s.status === 'FINISHED' || isCancelled(s))) return 'finished'
  return 'upcoming'
}

export function meetingEndDate(group) {
  return new Date(Math.max(...group.sessions.map(s => new Date(s.utcDate))))
}

export const isSprintWeekend = group => group.sessions.some(s => s.session === 'Sprint')

const endOf = s => new Date(s.endDate || s.utcDate).getTime()

// The race weekend to count down to: the first whose Grand Prix isn't over.
// Goes by the clock rather than `status`, which is only as new as the last
// poll. `current` is the session under way, `next` the next to start.
export function findNextRace(sessions, now) {
  const upcoming = groupByMeeting(sessions.filter(s => !isCancelled(s)))
    .map(group => ({ group, race: group.sessions.find(s => s.session === 'Race') }))
    .filter(({ race }) => race && endOf(race) > now)
    .sort((a, b) => byStart(a.race, b.race))[0]
  if (!upcoming) return null
  const { group, race } = upcoming
  return {
    group,
    race,
    current: group.sessions.find(s => new Date(s.utcDate) <= now && endOf(s) > now) ?? null,
    next: group.sessions.find(s => new Date(s.utcDate) > now) ?? null,
  }
}

// Whole days/hours/minutes until `date`, rounded up to the minute so it
// reaches zero only when the session actually starts.
export function countdownParts(date, now) {
  const minutes = Math.max(0, Math.ceil((new Date(date) - now) / 60000))
  return {
    days: Math.floor(minutes / 1440),
    hours: Math.floor((minutes % 1440) / 60),
    minutes: minutes % 60,
  }
}

// Viewer-local range, e.g. "Mar 12 – 14" or "Oct 30 – Nov 1".
export function formatWeekendDates(group) {
  const first = new Date(group.sessions[0].utcDate)
  const last = meetingEndDate(group)
  const long = d => d.toLocaleDateString([], { month: 'short', day: 'numeric' })
  if (first.toDateString() === last.toDateString()) return long(first)
  return `${long(first)} – ${first.getMonth() === last.getMonth() ? last.getDate() : long(last)}`
}

// Months of one season, in order, by each weekend's (local) race day.
export function groupByMonth(groups) {
  const months = new Map()
  for (const g of [...groups].sort((a, b) => meetingEndDate(a) - meetingEndDate(b))) {
    const label = meetingEndDate(g).toLocaleDateString([], { month: 'long' })
    months.set(label, [...(months.get(label) ?? []), g])
  }
  return [...months]
}
