import { useEffect, useMemo, useRef, useState } from 'react'
import { analyzeNflPlayoffs } from '@/lib/nflClinchInput'

const UNPLAYED = ['SCHEDULED', 'TIMED', 'IN_PLAY', 'PAUSED']

// The math only depends on records, clinch labels and which regular-season
// games are still to be played — not on the object identities the 60s poll
// replaces — so re-run it only when those actually change.
function signature(standings, matches) {
  const rows = (standings?.standings || [])
    .flatMap(g => g.table.map(r => `${r.team.id}:${r.won}-${r.lost}-${r.draw || 0}:${r.clincher || ''}:${r.division || ''}`))
  const games = (matches || [])
    .filter(m => !m.stage && UNPLAYED.includes(m.status))
    .map(m => `${m.id}:${m.status}`)
  return `${rows.join('|')}#${games.join('|')}`
}

/**
 * Exact playoff clinch/elimination math for both conferences (lib/nflClinch.js),
 * computed in a Web Worker so a few hundred ms of number-crunching never
 * freezes the page. -> { analysis, computing }.  `analysis` is null until the
 * first result lands, or if the data can't support the math (callers then rely
 * on ESPN's own statuses).
 */
export function useNflClinch(standings, matches) {
  const sig = useMemo(() => signature(standings, matches), [standings, matches])
  const latest = useRef({ standings, matches })
  latest.current = { standings, matches }
  const [state, setState] = useState({ sig: null, analysis: null })

  useEffect(() => {
    const { standings: st, matches: ms } = latest.current
    let cancelled = false
    const done = result => { if (!cancelled) setState({ sig, analysis: result }) }

    if (typeof Worker === 'undefined') {
      const timer = setTimeout(() => {
        try { done(analyzeNflPlayoffs(st, ms)) } catch { done(null) }
      }, 0)
      return () => { cancelled = true; clearTimeout(timer) }
    }

    const worker = new Worker(new URL('../workers/nflClinch.worker.js', import.meta.url), { type: 'module' })
    worker.onmessage = e => { done(e.data.result); worker.terminate() }
    worker.onerror = () => { done(null); worker.terminate() }
    worker.postMessage({ requestId: sig, standings: st, matches: ms })
    return () => { cancelled = true; worker.terminate() }
  }, [sig])

  return { analysis: state.analysis, computing: state.sig !== sig }
}
