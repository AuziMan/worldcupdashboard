import { useEffect, useState } from 'react'
import { countdownParts, findNextRace, formatWeekendDates, isSprintWeekend } from '@/lib/f1Schedule'

function formatSessionTime(session) {
  return new Date(session.utcDate).toLocaleString([], {
    weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  })
}

function Countdown({ date, now }) {
  const { days, hours, minutes } = countdownParts(date, now)
  const parts = [[days, 'day'], [hours, 'hour'], [minutes, 'minute']]
    .map(([value, unit]) => ({ value, unit: value === 1 ? unit : `${unit}s` }))
  return (
    <dl className="next-race-countdown" aria-label="Time until the race">
      {parts.map(({ value, unit }) => (
        <div key={unit}>
          <dt>{unit}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
}

export default function NextRace({ matches, onSelectMatch }) {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 10 * 1000)
    return () => clearInterval(timer)
  }, [])

  const upcoming = findNextRace(matches.matches, now)
  if (!upcoming) return null
  const { group, race, current, next } = upcoming
  const highlighted = current ?? next

  return (
    <section className="next-race" aria-labelledby="next-race-title">
      {group.circuitImage && <img className="next-race-track" src={group.circuitImage} alt="" />}
      <div className="next-race-body">
        <p className="next-race-meta">
          Next race{group.round ? ` · Round ${group.round}` : ''} · {formatWeekendDates(group)}
          {isSprintWeekend(group) && <span className="sprint-badge">Sprint</span>}
        </p>
        <h2 id="next-race-title" className="next-race-title">
          {group.countryFlag && <img className="meeting-group-flag" src={group.countryFlag} alt="" />}
          {group.meetingName}
        </h2>
        {current === race
          ? <p className="next-race-live">The race is on now</p>
          : <Countdown date={race.utcDate} now={now} />}
        <p className="next-race-time">{current === race ? 'Started' : 'Race starts'} {formatSessionTime(race)} your time</p>
        {highlighted && highlighted !== race && (
          <button className="next-race-session" onClick={() => onSelectMatch(highlighted)}>
            {current ? `On now: ${current.session}` : `Next session: ${next.session}, ${formatSessionTime(next)}`}
          </button>
        )}
      </div>
    </section>
  )
}
