import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import {
  findNextRace, formatWeekendDates, groupByMeeting, groupByMonth, isSprintWeekend, meetingStatus,
} from '@/lib/f1Schedule'

const STATUS_LABELS = { live: 'Live', finished: 'Finished', cancelled: 'Cancelled' }

function Weekend({ group, isNext, onSelectMatch }) {
  const status = meetingStatus(group)
  const label = isNext && status === 'upcoming' ? 'Next' : STATUS_LABELS[status]

  return (
    <li>
      <details className={`f1-weekend f1-weekend--${status}`}>
        <summary>
          <span className="f1-weekend-round">{group.round ? `R${group.round}` : '–'}</span>
          {group.countryFlag && <img className="meeting-group-flag" src={group.countryFlag} alt="" />}
          <span className="f1-weekend-name">
            {group.meetingName}
            <small>{group.location}</small>
          </span>
          {isSprintWeekend(group) && <span className="sprint-badge">Sprint</span>}
          {label && <span className={`f1-weekend-status${label === 'Next' || label === 'Live' ? ' f1-weekend-status--on' : ''}`}>{label}</span>}
          <span className="f1-weekend-dates">{formatWeekendDates(group)}</span>
          <ChevronDown className="f1-weekend-chevron" aria-hidden="true" />
        </summary>
        <ul className="f1-weekend-sessions">
          {group.sessions.map(s => (
            <li key={s.id}>
              <button onClick={() => onSelectMatch(s)}>
                <span>{s.session}</span>
                <time dateTime={s.utcDate}>
                  {new Date(s.utcDate).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
                </time>
              </button>
            </li>
          ))}
        </ul>
      </details>
    </li>
  )
}

export default function F1Calendar({ matches, onSelectMatch }) {
  const [picked, setPicked] = useState(null)
  const groups = groupByMeeting(matches?.matches ?? [])

  if (!groups.length) {
    return <p className="empty-state">The race calendar isn&apos;t available right now. Check back soon!</p>
  }

  const seasons = [...new Set(groups.map(g => g.season))].sort()
  const nextGroup = findNextRace(matches.matches, Date.now())?.group
  // Open on the season with racing left in it.
  const season = seasons.includes(picked) ? picked : nextGroup?.season ?? seasons.at(-1)
  const weekends = groups.filter(g => g.season === season)
  const races = weekends.filter(g => meetingStatus(g) !== 'cancelled')
  const sprints = races.filter(isSprintWeekend).length

  return (
    <div className="f1-calendar">
      <div className="f1-calendar-head">
        <div>
          <h2 className="section-title">{season} Calendar</h2>
          <p>{races.length} races, {sprints} with a Sprint. Times are in your time zone.</p>
        </div>
        {seasons.length > 1 && (
          <div className="f1-season-switch" role="group" aria-label="Season">
            {seasons.map(y => (
              <button key={y} aria-pressed={y === season} onClick={() => setPicked(y)}>{y}</button>
            ))}
          </div>
        )}
      </div>
      {groupByMonth(weekends).map(([month, monthGroups]) => (
        <section key={month}>
          <h3 className="date-divider">{month}</h3>
          <ul className="f1-weekend-list">
            {monthGroups.map(g => (
              <Weekend
                key={g.meetingKey}
                group={g}
                isNext={g.meetingKey === nextGroup?.meetingKey}
                onSelectMatch={onSelectMatch}
              />
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}
