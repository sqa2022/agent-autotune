const pass = (r) => r.status === 'pass'
export function stats(rows) {
  const ok = rows.filter(pass).length
  const ms = rows.reduce((sum, r) => sum + r.ms, 0)
  const tokens =
    rows.length && rows.every((r) => r.tokens > 0) ? rows.reduce((sum, r) => sum + r.tokens, 0) : null
  return {
    n: rows.length,
    ok,
    ms,
    tokens,
    msPerPass: ok ? Math.round(ms / ok) : null,
    tokensPerPass: ok && tokens ? Math.round(tokens / ok) : null,
    timeouts: rows.filter((r) => r.status === 'timeout').length,
    missing: rows.filter(
      (r) => !r.applied || ['client-error', 'provider-error', 'unobserved'].includes(r.status),
    ).length,
  }
}

export function select(rows, names) {
  // Called exactly once on search tasks. Original order breaks exact ties.
  const scores = names.map((name) => {
    const s = stats(rows.filter((r) => r.profile === name && r.split === 'search'))
    return { name, ...s }
  })
  // Compare costs on a single axis for the whole ranking, even when one
  // provider response omitted usage. Mixing axes makes the sort non-transitive.
  const compareTokens = scores.every((s) => s.tokens != null)
  return scores.sort(
    (a, b) =>
      a.missing - b.missing ||
      b.ok - a.ok ||
      a.timeouts - b.timeouts ||
      (compareTokens ? a.tokens - b.tokens : 0) ||
      a.ms - b.ms,
  )[0].name
}

export function paired(rows, candidate) {
  const groups = new Map()
  for (const r of rows) {
    if (r.split !== 'validation' || !['default', candidate].includes(r.profile)) continue
    const key = r.id + '/' + r.round
    const pair = groups.get(key) ?? { id: r.id, round: r.round }
    pair[r.profile === 'default' ? 'a' : 'b'] = r
    groups.set(key, pair)
  }
  return [...groups.values()].map((p) => {
    const result =
      !p.a || !p.b
        ? 'pending'
        : pass(p.a) === pass(p.b)
          ? pass(p.a)
            ? 'both'
            : 'neither'
          : pass(p.b)
            ? 'win'
            : 'loss'
    return { ...p, result }
  })
}

export function assess(manifest, rows, candidate, complete) {
  const search = stats(rows.filter((r) => r.split === 'search'))
  const pairs = paired(rows, candidate)
  const summary = (name) => stats(rows.filter((r) => r.split === 'validation' && r.profile === name))
  const baseline = summary('default')
  const trial = summary(candidate)
  const wins = pairs.filter((p) => p.result === 'win')
  const losses = pairs.filter((p) => p.result === 'loss')
  const distinct = new Set(wins.map((p) => p.id)).size
  const families = new Set(pairs.map((p) => p.a?.family)).size
  const expected = manifest.validationCount * manifest.repeats
  const saving = baseline.tokens && trial.tokens ? 1 - trial.tokens / baseline.tokens : null
  const searchBase = stats(rows.filter((r) => r.split === 'search' && r.profile === 'default'))
  const searchCandidate = stats(rows.filter((r) => r.split === 'search' && r.profile === candidate))
  const stable = manifest.repeats >= 2 && families >= 3
  let reason,
    recommend = false
  if (manifest.mode === 'check') reason = 'A single check cannot select a setting.'
  else if (
    !complete &&
    candidate &&
    search.n &&
    rows.every((r) => r.split === 'search' && r.status === 'timeout')
  ) {
    reason = 'Every search trial timed out. Increase the per-trial deadline before comparing profiles.'
  } else if (!complete || pairs.length !== expected || pairs.some((p) => p.result === 'pending'))
    reason = 'The paired comparison is incomplete.'
  else if (baseline.missing || trial.missing || searchBase.missing || searchCandidate.missing)
    reason = 'A client, provider or observation failed. Inspect the affected runs.'
  else if (!stable) reason = 'Use at least two rounds and three validation families.'
  else if (losses.length) reason = 'At least one passing task failed with the candidate.'
  else if (trial.timeouts > baseline.timeouts) reason = 'The candidate timed out more often.'
  else if (searchCandidate.ok < searchBase.ok) reason = 'The candidate lost passes during search.'
  else if (distinct >= 2 && trial.ok > baseline.ok) {
    reason = 'The candidate recovered at least two tasks without losing a passing pair.'
    recommend = true
  } else if (
    trial.ok === expected &&
    baseline.ok === expected &&
    saving >= 0.15 &&
    trial.ms <= baseline.ms * 1.1
  ) {
    reason = 'Every pair passed with at least 15% fewer total tokens and no more than 10% extra time.'
    recommend = true
  } else reason = 'No repeatable advantage under the selection rule.'
  return {
    candidate,
    recommend,
    reason,
    baseline,
    trial,
    search,
    saving,
    wins: wins.length,
    losses: losses.length,
    distinct,
    expected,
    complete,
  }
}
