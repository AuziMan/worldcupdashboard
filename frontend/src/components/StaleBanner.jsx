/* eslint-disable react/prop-types */
// Shown when the last successful fetch is too old to trust (see hooks/
// useStale.js). Live badges are dimmed alongside it (`.app--stale` /
// `.welcome--stale` in redesign.css) so the page never presents an old
// score or "Live" label as if it were current.
export default function StaleBanner({ lastFetched }) {
  const since = lastFetched
    ? ` Last updated ${lastFetched.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.`
    : ''
  return (
    <div className="stale-banner" role="status">
      <strong>Reconnecting…</strong> Scores and live status may be out of date.{since}
    </div>
  )
}
