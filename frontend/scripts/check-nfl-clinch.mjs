// Verifies src/lib/nflClinch.js against a deliberately naive brute-force
// reference (explicit enumeration of every division-winner choice and every
// wild-card tie resolution) on thousands of random mini-leagues, including
// that dropping already-eliminated teams never changes anyone else's answer.
// Run from frontend/:  node scripts/check-nfl-clinch.mjs   (exits 1 on any mismatch)
import { analyzeConference } from '../src/lib/nflClinch.js'

let seed = 12345
const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296 }
const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1))

// ---- naive reference: explicit enumeration of every tie resolution ----
function combos(arr, k) {
  if (k === 0) return [[]]
  if (arr.length < k) return []
  const [h, ...t] = arr
  return [...combos(t, k - 1).map(c => [h, ...c]), ...combos(t, k)]
}
function possibleSets(units, divOf, D, K) {
  const N = units.length
  // each division's possible winners: the teams tied for the top
  const winnerChoices = []
  for (let d = 0; d < D; d++) {
    const members = [...Array(N).keys()].filter(i => divOf[i] === d)
    const mx = Math.max(...members.map(i => units[i]))
    winnerChoices.push(members.filter(i => units[i] === mx))
  }
  const sets = new Set()
  const pick = (d, chosen) => {
    if (d === D) {
      const pool = [...Array(N).keys()].filter(i => !chosen.includes(i))
      const sorted = [...pool].sort((a, b) => units[b] - units[a])
      const take = Math.min(K, sorted.length)
      const cutoff = units[sorted[take - 1]]
      const sure = sorted.filter(i => units[i] > cutoff)
      const tied = sorted.filter(i => units[i] === cutoff)
      for (const c of combos(tied, take - sure.length)) {
        sets.add([...chosen, ...sure, ...c].sort((a, b) => a - b).join(','))
      }
      return
    }
    for (const w of winnerChoices[d]) pick(d + 1, [...chosen, w])
  }
  pick(0, [])
  return [...sets].map(s => new Set(s.split(',').filter(x => x !== '').map(Number)))
}
function naive({ teams, games, K, eliminatedTruth }) {
  const N = teams.length
  const divNames = [...new Set(teams.map(t => t.division))]
  const divOf = teams.map(t => divNames.indexOf(t.division))
  const idx = new Map(teams.map((t, i) => [t.id, i]))
  const base = teams.map(t => t.units)
  const out = teams.map(() => ({ anyOpt: false, allWorst: true, possible: {}, fail: {}, seen: {}, okNotWin: {}, failWin: {} }))
  const own = teams.map(() => [])
  games.forEach((g, gi) => {
    if (idx.has(g.home)) own[idx.get(g.home)].push({ gi, home: true })
    if (idx.has(g.away)) own[idx.get(g.away)].push({ gi, home: false })
  })
  const total = 3 ** games.length
  for (let code = 0; code < total; code++) {
    let c = code
    const o = games.map(() => { const r = c % 3; c = Math.floor(c / 3); return r })
    const W = [...base]
    games.forEach((g, gi) => {
      const hi = idx.has(g.home) ? idx.get(g.home) : -1
      const ai = idx.has(g.away) ? idx.get(g.away) : -1
      if (o[gi] === 0) { if (hi >= 0) W[hi] += 2 } else if (o[gi] === 1) { if (ai >= 0) W[ai] += 2 } else { if (hi >= 0) W[hi]++; if (ai >= 0) W[ai]++ }
    })
    const sets = possibleSets(W, divOf, divNames.length, K)
    for (let i = 0; i < N; i++) {
      const opt = sets.some(s => s.has(i))
      const worst = sets.every(s => s.has(i))
      const r = out[i]
      if (opt) r.anyOpt = true
      if (!worst) r.allWorst = false
      const u = W[i] - base[i]
      r.seen[u] = 1
      if (opt) r.possible[u] = 1
      if (!worst) r.fail[u] = 1
      own[i].forEach((og, j) => {
        const won = og.home ? o[og.gi] === 0 : o[og.gi] === 1
        if (won) { if (!worst) r.failWin[j] = 1 } else if (opt) r.okNotWin[j] = 1
      })
    }
  }
  return { out, own }
}

function randomLeague() {
  const shapes = [{ D: 2, per: 3, K: 1 }, { D: 2, per: 3, K: 2 }, { D: 3, per: 2, K: 2 }, { D: 2, per: 4, K: 2 }]
  const { D, per, K } = shapes[ri(0, shapes.length - 1)]
  const teams = []
  for (let d = 0; d < D; d++) for (let k = 0; k < per; k++) teams.push({ id: `t${d}${k}`, division: `D${d}`, units: ri(0, 6) * 2 + (rnd() < 0.3 ? 1 : 0) })
  const games = []
  const nG = ri(3, 8)
  for (let g = 0; g < nG; g++) {
    const a = ri(0, teams.length - 1); let b = ri(0, teams.length - 1)
    const outside = rnd() < 0.25
    if (!outside) while (b === a) b = ri(0, teams.length - 1)
    games.push(rnd() < 0.5 ? { id: `g${g}`, home: teams[a].id, away: outside ? null : teams[b].id } : { id: `g${g}`, home: outside ? null : teams[b].id, away: teams[a].id })
    if (games[g].home === games[g].away) games[g].away = null
  }
  return { teams, games, K }
}

let skipped = 0, checked = 0, mismatches = 0, prunedMismatch = 0, statusCount = { clinched: 0, eliminated: 0, alive: 0 }
for (let t = 0; t < 1500; t++) {
  const { teams, games, K } = randomLeague()
  const res = analyzeConference({ teams, games, wildCards: K })
  if (res.mode !== 'ties') { skipped++; continue }
  const ref = naive({ teams, games, K })
  teams.forEach((tm, i) => {
    const r = ref.out[i], e = res.teams.get(tm.id)
    const refStatus = !r.anyOpt ? 'eliminated' : r.allWorst ? 'clinched' : 'alive'
    checked++
    statusCount[refStatus]++
    let bad = e.status !== refStatus
    if (!bad && refStatus === 'alive') {
      const maxU = 2 * ref.own[i].length
      let minU = 0; while (minU <= maxU && !r.possible[minU]) minU++
      let gf = null; for (let u = maxU; u >= 0; u--) { if (!r.seen[u]) continue; if (r.fail[u]) break; gf = u }
      const mustWin = ref.own[i].map((og, j) => (!r.okNotWin[j] ? games[og.gi].id : null)).filter(Boolean)
      const winAndIn = ref.own[i].map((og, j) => (!r.failWin[j] ? games[og.gi].id : null)).filter(Boolean)
      bad = e.minUnits !== minU || e.guaranteedFromUnits !== gf || JSON.stringify([...e.mustWin].sort()) !== JSON.stringify([...mustWin].sort()) || JSON.stringify([...e.winAndIn].sort()) !== JSON.stringify([...winAndIn].sort())
    }
    if (bad) { mismatches++; if (mismatches <= 3) console.log('MISMATCH', JSON.stringify({ tm, e, refStatus, teams, games, K }).slice(0, 600)) }
  })
  // pruning check: flag truly-eliminated teams as officially eliminated; others' answers must not change
  const flagged = teams.map((tm, i) => ({ ...tm, eliminated: !ref.out[i].anyOpt }))
  if (flagged.some(f => f.eliminated)) {
    const res2 = analyzeConference({ teams: flagged, games, wildCards: K })
    teams.forEach(tm => {
      const a = res.teams.get(tm.id), b = res2.teams.get(tm.id)
      if (a.status === 'eliminated') return
      const norm = r => JSON.stringify(r, (k, v) => (Array.isArray(v) ? [...v].sort() : v))
      if (norm(a) !== norm(b)) { prunedMismatch++; if (prunedMismatch <= 2) console.log('PRUNE MISMATCH', JSON.stringify({ a, b })) }
    })
  }
}
console.log({ skipped, teamChecks: checked, mismatches, prunedMismatch, statusCount })

if (mismatches || prunedMismatch) { console.error('FAILED'); process.exit(1) }
console.log('OK')
