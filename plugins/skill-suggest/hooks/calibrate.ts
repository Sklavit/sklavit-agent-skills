/**
 * Calibrated probabilities for the band's options: up to three skills (by rank) and "without".
 *
 * Probabilities are listed skills first, in rank order, then "without" last, so they sum to 1.
 * - Fewer than MIN_FIT resolved records: Haiku's confidences turned into a prior, shrunk toward how often the person
 *   picked each rank (`shrunk`).
 * - From MIN_FIT on: a conditional logit fitted to the person's choices (`fit`, `predict`):
 *   u(skill i) = b * logit(c_i) + rank_bias[i] + skill_offset[skill]; u(without) = 0; P = softmax(u).
 */

export type Choice = 1 | 2 | 3 | 'without'
export type Shown = {
  id: string
  at: number
  mode: 'hold' | 'after'
  cands: { skill: string; c: number }[]
  /** The probabilities shown, skills then without: the stats compare them with what was chosen. */
  probs: number[]
  choice: Choice | null
}
export type Model = { b: number; rank: number[]; skill: Record<string, number> }

export const MIN_FIT = 30
/** How many records Haiku's own confidences count for, before there is a fit. */
const PRIOR_WEIGHT = 10
const L2_RANK = 0.1
const L2_SKILL = 1
const STEPS = 300
const RATE = 0.5

const clamp = (c: number) => Math.min(0.99, Math.max(0.01, c))
const logit = (c: number) => Math.log(clamp(c) / (1 - clamp(c)))
const normalise = (w: number[]) => {
  const sum = w.reduce((a, b) => a + b, 0)
  return sum > 0 ? w.map(x => x / sum) : w.map(() => 1 / w.length)
}

/** Position of a choice among the options of a record with `n` skills; undefined when it has no such rank. */
export function position(choice: Choice, n: number): number | undefined {
  if (choice === 'without') return n
  return choice <= n ? choice - 1 : undefined
}

/** Haiku's confidences as probabilities: each skill by its confidence, "without" by 1 - the top confidence. */
export function prior(cs: readonly number[]): number[] {
  const top = Math.max(0, ...cs)
  return normalise([...cs.map(clamp), clamp(1 - top)])
}

/** The prior, pulled toward how often the person picked rank 1, 2, 3 or "without" when it was on offer. */
export function shrunk(cs: readonly number[], records: readonly Shown[]): number[] {
  const n = cs.length
  const q = prior(cs)
  const resolved = records.filter(r => r.choice !== null)
  if (resolved.length === 0) return q
  // Rate of each rank (and without) among the records that offered it.
  const rates = q.map((_, k) => {
    const offered = resolved.filter(r => (k === n ? true : r.cands.length > k))
    const picked = offered.filter(r => position(r.choice as Choice, r.cands.length) === (k === n ? r.cands.length : k))
    return offered.length === 0 ? q[k] ?? 0 : picked.length / offered.length
  })
  const f = normalise(rates)
  const N = resolved.length
  return q.map((qk, k) => (PRIOR_WEIGHT * qk + N * (f[k] ?? 0)) / (PRIOR_WEIGHT + N))
}

function utilities(cands: readonly { skill: string; c: number }[], m: Model) {
  return [...cands.map((x, i) => m.b * logit(x.c) + (m.rank[i] ?? 0) + (m.skill[x.skill] ?? 0)), 0]
}

export function predict(cands: readonly { skill: string; c: number }[], m: Model): number[] {
  const u = utilities(cands, m)
  const top = Math.max(...u)
  return normalise(u.map(x => Math.exp(x - top)))
}

/** Gradient ascent on the penalised log-likelihood of the person's choices. */
export function fit(records: readonly Shown[]): Model {
  const data = records.filter(r => r.choice !== null && position(r.choice, r.cands.length) !== undefined)
  const m: Model = { b: 1, rank: [0, 0, 0], skill: {} }
  if (data.length === 0) return m
  for (let step = 0; step < STEPS; step += 1) {
    let gb = 0
    const gr = [0, 0, 0]
    const gs: Record<string, number> = {}
    for (const r of data) {
      const p = predict(r.cands, m)
      const chosen = position(r.choice as Choice, r.cands.length) as number
      r.cands.forEach((x, i) => {
        const d = (i === chosen ? 1 : 0) - (p[i] ?? 0)
        gb += d * logit(x.c)
        gr[i] = (gr[i] ?? 0) + d
        gs[x.skill] = (gs[x.skill] ?? 0) + d
      })
    }
    const n = data.length
    m.b += (RATE * gb) / n
    // Penalties are worth L2_* records each, so a skill's own data outweighs them as it grows.
    for (let i = 0; i < 3; i += 1) m.rank[i] = (m.rank[i] ?? 0) + (RATE * ((gr[i] ?? 0) - L2_RANK * (m.rank[i] ?? 0))) / n
    for (const [s, g] of Object.entries(gs)) m.skill[s] = (m.skill[s] ?? 0) + (RATE * (g - L2_SKILL * (m.skill[s] ?? 0))) / n
  }
  return m
}

/** The probabilities to show for these candidates, from the records so far. */
export function probabilities(cands: readonly { skill: string; c: number }[], records: readonly Shown[]): number[] {
  const resolved = records.filter(r => r.choice !== null)
  if (resolved.length < MIN_FIT) return shrunk(cands.map(x => x.c), resolved)
  return predict(cands, fit(resolved))
}

/** Predicted vs actual rate per option, and the mean log-loss of what was shown. */
export function stats(records: readonly Shown[]) {
  const resolved = records.filter(r => r.choice !== null)
  const rows = (['1', '2', '3', 'without'] as const).map(label => {
    const offered = resolved.filter(r => label === 'without' || r.cands.length >= Number(label))
    const at = (r: Shown) => (label === 'without' ? r.cands.length : Number(label) - 1)
    const predicted = offered.reduce((a, r) => a + (r.probs[at(r)] ?? 0), 0)
    const actual = offered.filter(r => position(r.choice as Choice, r.cands.length) === at(r)).length
    return { label, offered: offered.length, predicted: offered.length ? predicted / offered.length : 0, actual: offered.length ? actual / offered.length : 0 }
  })
  const losses = resolved.map(r => -Math.log(Math.max(1e-6, r.probs[position(r.choice as Choice, r.cands.length) ?? -1] ?? 1e-6)))
  const logLoss = losses.length ? losses.reduce((a, b) => a + b, 0) / losses.length : 0
  return { resolved: resolved.length, total: records.length, rows, logLoss }
}
