// Exhaustive playoff-clinching math for one NFL conference.
//
// Tries every possible outcome of the games still left that can affect the
// conference's not-yet-eliminated teams, and records, per team, in which
// scenarios it makes the playoffs. Tiebreakers are NOT predicted (the real
// ones need full head-to-head / common-opponent / strength data); instead
// every tie is evaluated both ways, so nothing is ever overstated:
//   - "can still make it" assumes the team wins every tiebreaker it's in;
//   - "guaranteed" assumes it loses every tiebreaker it's in.
// A team that only gets in (or out) on a tiebreaker therefore reads as
// "undecided", never as clinched/eliminated.
//
// Playoff rules modelled: the best team of each division gets in (ties for a
// division lead can go either way), then the best `wildCards` of everyone
// else, ranked by wins (ties at the cutoff can go either way). Win = 1,
// tie = ½ (kept as integer "half-win units": win 2, tie 1, loss 0).
//
// How it stays fast AND exact about ties: only games between two
// still-alive teams of this conference are enumerated. Every other game
// (against the other conference, or an eliminated team) changes just one
// team's win total, and more wins for *someone else* can never help a team —
// so when judging team X, every other team's such games are set to their
// extremes (all lost for X's best case, all won for X's worst case) and only
// X's own are enumerated. Checked against a brute-force reference on
// thousands of random leagues.
//
// Pure function — no DOM, no React — so it can run in a Web Worker and be
// tested directly.

const DEFAULT_MAX_LEAVES = 700_000 // per team, per tiebreak case

/**
 * @param {object} input
 * @param {{id:string, division:string, units:number, eliminated?:boolean}[]} input.teams
 *        every team in the conference; `units` = 2*wins + ties already earned.
 * @param {{id:string, home:string|null, away:string|null}[]} input.games
 *        remaining games with ≥1 team in this conference (null = other conference).
 * @param {number} [input.wildCards=3]
 * @param {number} [input.maxLeaves]  scenario budget per team; over it → mode null.
 * @returns {{mode: 'ties'|'noTies'|null, relevantGames: number, teams: Map}}
 */
export function analyzeConference({ teams, games, wildCards = 3, maxLeaves = DEFAULT_MAX_LEAVES }) {
  const N = teams.length
  const index = new Map(teams.map((t, i) => [t.id, i]))
  const divNames = [...new Set(teams.map(t => t.division))]
  const D = divNames.length
  const divOf = Int32Array.from(teams.map(t => divNames.indexOf(t.division)))
  const eliminated = teams.map(t => Boolean(t.eliminated))
  const base = Int32Array.from(teams.map(t => t.units))

  const results = new Map()
  const aliveIdx = []
  for (let i = 0; i < N; i++) {
    if (eliminated[i]) results.set(teams[i].id, { status: 'eliminated', source: 'official' })
    else aliveIdx.push(i)
  }

  // Inner games: both sides alive in this conference — these are enumerated.
  // Anything else touching an alive team is that team's own "outside" game.
  const inner = []
  const outsideCount = new Int32Array(N)
  const outsideIds = Array.from({ length: N }, () => [])
  let relevantGames = 0
  for (const g of games) {
    const hi = g.home != null && index.has(g.home) ? index.get(g.home) : -1
    const ai = g.away != null && index.has(g.away) ? index.get(g.away) : -1
    const hAlive = hi >= 0 && !eliminated[hi]
    const aAlive = ai >= 0 && !eliminated[ai]
    if (hAlive && aAlive) { inner.push({ id: g.id, hi, ai }); relevantGames++ }
    else if (hAlive || aAlive) {
      const t = hAlive ? hi : ai
      outsideCount[t]++
      outsideIds[t].push(g.id)
      relevantGames++
    }
  }
  const I = inner.length
  const maxOut = aliveIdx.reduce((m, i) => Math.max(m, outsideCount[i]), 0)

  let options
  if (3 ** I * (2 * maxOut + 1) <= maxLeaves) options = 3
  else if (2 ** I * (maxOut + 1) <= maxLeaves) options = 2
  else return { mode: null, relevantGames, teams: results }

  const addOpt = new Int32Array(N)   // others' outside games all lost (best for X)
  const addWorst = new Int32Array(N) // others' outside games all won (worst for X)
  const m1 = new Int32Array(D)
  const m2 = new Int32Array(D)
  const removed = new Uint8Array(D)
  const top = new Int32Array(wildCards + 1)
  const W0 = new Int32Array(N)
  const outcome = new Int8Array(I) // 0 home wins, 1 away wins, 2 tie

  // Fill m1/m2 (best two totals per division) and `top` (the best wildCards+1
  // wild-card-pool totals) for totals W0 + add.
  function prepare(add) {
    m1.fill(-1)
    m2.fill(-1)
    for (let i = 0; i < N; i++) {
      const v = W0[i] + add[i]
      const d = divOf[i]
      if (v > m1[d]) { m2[d] = m1[d]; m1[d] = v } else if (v > m2[d]) m2[d] = v
    }
    removed.fill(0)
    top.fill(-1)
    for (let i = 0; i < N; i++) {
      const v = W0[i] + add[i]
      const d = divOf[i]
      if (!removed[d] && v === m1[d]) { removed[d] = 1; continue }
      let k = top.length - 1
      if (v <= top[k]) continue
      while (k > 0 && top[k - 1] < v) { top[k] = top[k - 1]; k-- }
      top[k] = v
    }
  }

  for (const X of aliveIdx) {
    const id = teams[X].id
    const ownInner = []
    inner.forEach((g, gi) => {
      if (g.hi === X) ownInner.push({ gi, home: true })
      else if (g.ai === X) ownInner.push({ gi, home: false })
    })
    const o = outsideCount[X]
    const size = 2 * (ownInner.length + o) + 1
    const possibleAt = new Uint8Array(size)
    const failAt = new Uint8Array(size)
    const seenAt = new Uint8Array(size)
    const okIfNotWin = new Uint8Array(ownInner.length)
    const failIfWin = new Uint8Array(ownInner.length)
    let okOutNotWin = 0
    let failOutWin = 0
    let anyOpt = 0
    let allWorst = 1

    for (let i = 0; i < N; i++) addWorst[i] = eliminated[i] ? 0 : 2 * outsideCount[i]
    addOpt.fill(0)
    W0.set(base)
    const step = options === 3 ? 1 : 2

    const leaf = () => {
      const innerUnits = W0[X] - base[X]
      for (let uOut = 0; uOut <= 2 * o; uOut += step) {
        addOpt[X] = uOut
        addWorst[X] = uOut
        prepare(addOpt)
        const vo = W0[X] + uOut
        const opt = vo >= m1[divOf[X]] || vo >= top[wildCards - 1]
        prepare(addWorst)
        const rivalMax = vo === m1[divOf[X]] ? m2[divOf[X]] : m1[divOf[X]]
        const worst = vo > rivalMax || vo > top[wildCards]
        if (opt) anyOpt = 1
        if (!worst) allWorst = 0
        const u = innerUnits + uOut
        seenAt[u] = 1
        if (opt) possibleAt[u] = 1
        if (!worst) failAt[u] = 1
        for (let j = 0; j < ownInner.length; j++) {
          const oc = outcome[ownInner[j].gi]
          const won = ownInner[j].home ? oc === 0 : oc === 1
          if (won) { if (!worst) failIfWin[j] = 1 } else if (opt) okIfNotWin[j] = 1
        }
        if (o > 0) {
          if (opt && uOut < 2 * o) okOutNotWin = 1
          if (!worst && uOut >= 2) failOutWin = 1
        }
      }
    }

    const dfs = gi => {
      if (gi === I) { leaf(); return }
      const { hi, ai } = inner[gi]
      outcome[gi] = 0
      W0[hi] += 2
      dfs(gi + 1)
      W0[hi] -= 2
      outcome[gi] = 1
      W0[ai] += 2
      dfs(gi + 1)
      W0[ai] -= 2
      if (options === 3) {
        outcome[gi] = 2
        W0[hi] += 1
        W0[ai] += 1
        dfs(gi + 1)
        W0[hi] -= 1
        W0[ai] -= 1
      }
    }
    dfs(0)

    if (!anyOpt) { results.set(id, { status: 'eliminated', source: 'math' }); continue }
    if (allWorst) { results.set(id, { status: 'clinched', source: 'math' }); continue }

    let minUnits = 0
    while (minUnits < size && !possibleAt[minUnits]) minUnits++
    let guaranteedFromUnits = null
    for (let u = size - 1; u >= 0; u--) {
      if (!seenAt[u]) continue
      if (failAt[u]) break
      guaranteedFromUnits = u
    }
    const mustWin = ownInner.filter((g, j) => !okIfNotWin[j]).map(g => inner[g.gi].id)
    const winAndIn = ownInner.filter((g, j) => !failIfWin[j]).map(g => inner[g.gi].id)
    if (o > 0 && !okOutNotWin) mustWin.push(...outsideIds[X])
    if (o > 0 && !failOutWin) winAndIn.push(...outsideIds[X])
    results.set(id, {
      status: 'alive',
      minUnits,
      guaranteedFromUnits,
      maxUnits: 2 * (ownInner.length + o),
      mustWin,
      winAndIn,
    })
  }
  return { mode: options === 3 ? 'ties' : 'noTies', relevantGames, teams: results }
}
