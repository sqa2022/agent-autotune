import { cost, describe, policyId, standard } from './policy.js'

const passed = (r) => r.status === 'pass'
const invalid = (r) => ['provider-error', 'client-error', 'unobserved', 'no-dispatch'].includes(r.status)
// Report one terminal failure per attempt. Earlier rejected calls still appear
// in the trace when a later edit reaches the grader.
export function failureStage(r) {
  if (r.status === 'pass') return null
  if (r.status === 'timeout') return 'Timeout'
  if (invalid(r)) return 'Execution error'
  if (r.status === 'no-call') return 'No call'
  if (!r.edited) {
    if (r.tools?.some((t) => t.cause === 'text-mismatch')) return 'Text mismatch'
    if (r.tools?.some((t) => t.cause === 'permission')) return 'Permission denied'
    if (r.tools?.some((t) => !t.ok)) return 'Rejected call'
    return 'No edit'
  }
  if (['load-error', 'missing-export', 'missing-source'].includes(r.failure)) return 'Broken module'
  if (r.visible?.[0] !== r.visible?.[1]) return 'Public test'
  return 'Hidden test'
}
export function failures(rows) {
  const groups = Map.groupBy(
    rows.filter((r) => !passed(r)),
    failureStage,
  )
  return Array.from(groups, ([stage, items]) => ({ stage, n: items.length, ms: cost(items).ms })).sort(
    (a, b) => b.n - a.n,
  )
}
function stats(rows) {
  const values = cost(rows)
  const { pass, ms, tokens } = values
  return {
    n: rows.length,
    ...values,
    failures: failures(rows),
    errors: rows.filter(invalid).length,
    edits: rows.filter((r) => r.edited).length,
    msPerPass: pass ? Math.round(ms / pass) : null,
    tokensPerPass: pass && tokens ? Math.round(tokens / pass) : null,
  }
}
export function pairs(rows, control = 'baseline', arm = 'learned') {
  const results = new Map()
  for (const r of rows) {
    if (r.split !== 'validation' || ![control, arm].includes(r.arm)) continue
    const key = r.id + '/' + r.round
    const pair = results.get(key) ?? { id: r.id, family: r.family, round: r.round }
    pair[r.arm === control ? 'a' : 'b'] = r
    results.set(key, pair)
  }
  return Array.from(results.values(), (p) => ({
    ...p,
    outcome:
      !p.a || !p.b
        ? 'pending'
        : passed(p.a)
          ? passed(p.b)
            ? 'both'
            : 'lost'
          : passed(p.b)
            ? 'won'
            : 'neither',
  }))
}

// Each family votes once according to its average paired pass difference.
// Report the exact two-sided sign test. Repeats never increase its sample size.
function sign(deltas) {
  const positive = deltas.filter((d) => d > 0).length
  const negative = deltas.filter((d) => d < 0).length
  const n = positive + negative
  let cumulative = 1,
    term = 1
  for (let i = 1; i <= Math.min(positive, negative); i++) {
    term *= (n - i + 1) / i
    cumulative += term
  }
  return {
    positive,
    negative,
    tied: deltas.length - n,
    p: n ? Math.min(1, (2 * cumulative) / 2 ** n) : null,
  }
}
export function compare(rows, control, arm) {
  const trials = pairs(rows, control, arm)
  const full = trials.filter((p) => p.outcome !== 'pending')
  const wins = full.filter((p) => p.outcome === 'won').length
  const losses = full.filter((p) => p.outcome === 'lost').length
  const families = Map.groupBy(full, (p) => p.family)
  const deltas = [...families.values()].map(
    (group) => group.reduce((n, p) => n + Number(passed(p.b)) - Number(passed(p.a)), 0) / group.length,
  )
  const baseline = stats(full.map((p) => p.a)),
    challenger = stats(full.map((p) => p.b))
  return {
    baseline,
    challenger,
    wins,
    losses,
    paired: full.length,
    sign: sign(deltas),
    delta: full.length ? (wins - losses) / full.length : null,
    saved: baseline.tokens && challenger.tokens ? 1 - challenger.tokens / baseline.tokens : null,
  }
}
export function summary({ manifest, rows, selected, complete }) {
  const holdout = rows.filter((r) => r.split === 'validation')
  const experiment = compare(holdout, 'baseline', 'learned')
  const reference = compare(holdout, 'manual', 'learned')
  const search = stats(rows.filter((r) => r.split === 'search'))
  const { baseline, challenger, sign, losses, saved } = experiment
  const intact =
    complete &&
    experiment.paired === manifest.repeats * manifest.validation.length &&
    experiment.paired === reference.paired
  let reason,
    qualified = false
  if (!intact) reason = 'The comparison is incomplete.'
  else if (policyId(selected) === policyId(standard)) reason = 'Search retained the initial setup.'
  else if (rows.some(invalid)) reason = 'Inspect the client or provider errors before trusting this run.'
  else if (manifest.repeats < 2 || sign.positive + sign.negative + sign.tied < 3)
    reason = 'Use at least two rounds and three validation families.'
  else if (losses) reason = 'The change lost a passing baseline trial.'
  else if (challenger.timeouts > baseline.timeouts) reason = 'The change introduced more timeouts.'
  else if (challenger.pass < reference.baseline.pass) reason = 'Manual guidance passed more trials.'
  else if (sign.positive >= 2) {
    reason = 'Recovered at least two validation families and kept every baseline pass.'
    qualified = true
  } else if (
    challenger.pass === challenger.n &&
    baseline.pass === baseline.n &&
    saved >= 0.15 &&
    challenger.ms <= baseline.ms * 1.1
  ) {
    reason =
      'Both setups passed every trial. The change saved at least 15% of reported tokens within the time margin.'
    qualified = true
  } else reason = 'No repeatable improvement under the decision rule.'
  return {
    complete: intact,
    qualified,
    reason,
    choice: selected ? describe(selected) : null,
    search,
    experiment,
    reference,
  }
}
