import { useEffect, useState } from 'react'

// How old the last *successful* fetch can get before we stop presenting what's
// on screen as current. Polls run every 60s, so this tolerates two missed
// polls before the UI admits it may be out of date.
export const STALE_AFTER_MS = 3 * 60 * 1000
const CHECK_EVERY_MS = 15 * 1000

// True once `lastFetched` (a Date of the last successful fetch) is older than
// `staleAfterMs`. Re-evaluated on a timer, because staleness is exactly the
// case where no new data — and so no re-render — is arriving.
export function useStale(lastFetched, staleAfterMs = STALE_AFTER_MS) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), CHECK_EVERY_MS)
    return () => clearInterval(id)
  }, [])
  return lastFetched ? now - lastFetched.getTime() > staleAfterMs : false
}
