import { isDeepStrictEqual } from 'node:util'
import { verifyEvolution } from './evolution.js'
import { pairs, compare } from './comparison.js'
import { describe } from './policy.js'

const armNames = ['baseline', 'manual', 'learned']
function setup(run, arm) {
  const { manifest: m, selected } = run
  if (!armNames.includes(arm)) throw Error('Choose baseline, manual or learned')
  const policy = arm === 'learned' ? describe(selected) : arm === 'baseline' ? 'default' : 'manual'
  return {
    model: m.model.name,
    digest: m.model.digest,
    quant: m.model.quant,
    runner: m.agent,
    client: m.client,
    server: m.model.server,
    version: m.release,
    platform: m.platform,
    node: m.node,
    steps: m.steps,
    policy,
  }
}

// A cross-run diff is descriptive. Comparisons can span client versions,
// models and retry limits. It cannot authorize installing a new policy.
export function diffRuns(left, right, from = 'learned', to = 'learned') {
  const a = verifyEvolution(left),
    b = verifyEvolution(right)
  if (!a.complete || !b.complete) throw Error('Both runs must be complete')
  for (const field of ['suite', 'search', 'validation', 'repeats', 'timeout']) {
    if (!isDeepStrictEqual(a.manifest[field], b.manifest[field]))
      throw Error('Cannot pair runs with different ' + field)
  }
  const base = setup(a, from),
    change = setup(b, to)
  const differences = Object.keys(base).filter((k) => base[k] !== change[k])
  const extract = (run, arm, role) =>
    run.rows.filter((r) => r.arm === arm).map((r) => ({ ...r, arm: role }))
  const rows = [...extract(a, from, 'a'), ...extract(b, to, 'b')]
  const { baseline, challenger, wins, losses, paired, delta } = compare(rows, 'a', 'b')
  const trials = pairs(rows, 'a', 'b').map((p) => ({
    id: p.id,
    family: p.family,
    round: p.round,
    before: p.a.status,
    after: p.b.status,
    outcome: p.outcome,
  }))
  return {
    suite: a.manifest.suite,
    timeout: a.manifest.timeout,
    repeats: a.manifest.repeats,
    from,
    to,
    base,
    change,
    differences,
    baseline,
    challenger,
    wins,
    losses,
    paired,
    delta,
    trials,
    errors: baseline.errors + challenger.errors,
    recording: Boolean(a.recording || b.recording),
  }
}
export function diffText(d) {
  const n = (r) => r.pass + '/' + r.n
  const results = [
    'Before   ' + d.base.model + '   ' + d.base.runner + ' / ' + d.from + '   ' + n(d.baseline),
    'After    ' + d.change.model + '   ' + d.change.runner + ' / ' + d.to + '   ' + n(d.challenger),
    '',
    d.wins +
      ' gained, ' +
      d.losses +
      ' lost in ' +
      d.paired +
      ' pairs. ' +
      d.errors +
      ' execution errors.',
    ...d.trials
      .filter((t) => t.outcome === 'won' || t.outcome === 'lost')
      .map(
        (t) =>
          (t.outcome === 'won' ? '+ ' : '- ') +
          t.id +
          ' · round ' +
          t.round +
          '   ' +
          t.before +
          ' → ' +
          t.after,
      ),
    '',
    ...d.differences.map((k) => k.padEnd(10) + d.base[k] + ' → ' + d.change[k]),
    'Runs are matched by task and round. They may differ in more than one setting.',
  ]
  return results.join('\n')
}
