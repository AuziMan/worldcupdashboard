// Runs the playoff scenario math off the main thread (see lib/nflClinch.js).
import { analyzeNflPlayoffs } from '../lib/nflClinchInput'

self.onmessage = event => {
  const { requestId, standings, matches } = event.data
  let result = null
  try {
    result = analyzeNflPlayoffs(standings, matches)
  } catch {
    // leave null: the page falls back to ESPN's official statuses
  }
  self.postMessage({ requestId, result })
}
