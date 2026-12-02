import { useEffect } from 'react'
import { isTabVisible } from '@/lib/polling'

// Interval polling skips hidden tabs (see lib/polling.js), so catch up
// immediately when the tab comes back instead of showing stale scores for up
// to a poll interval.
export function useRefetchOnVisible(refetch) {
  useEffect(() => {
    function onVisible() {
      if (isTabVisible()) refetch()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [refetch])
}
