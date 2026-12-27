import { state, observe, decide, validName } from './retry.js'

export function parseTraces(raw) {
  const rows = [],
    seen = new Set()
  let steps = 0,
    tokens = 0
  for (const [index, line] of raw
    .replace(/^\uFEFF/, '')
    .split('\n')
    .entries()) {
    if (!line.trim()) continue
    const bad = (message) => {
      throw Error('Line ' + (index + 1) + ' · ' + message)
    }
    let v
    try {
      v = JSON.parse(line)
    } catch {
      bad('Invalid JSON')
    }
    if (
      !validName(v?.id) ||
      !validName(v.model) ||
      !Array.isArray(v.steps) ||
      !v.steps.length ||
      v.steps.length > 64
    )
      bad('Supply id, model and 1–64 steps')
    const key = v.model + '\n' + v.id
    if (seen.has(key)) bad('Duplicate model and task')
    seen.add(key)
    const s = state(),
      timeline = []
    let total = 0
    for (const [i, t] of v.steps.entries()) {
      if (!Number.isSafeInteger(t?.tokens) || t.tokens < 1) bad('Missing or invalid total token count')
      if (t.event === 'pass' && i !== v.steps.length - 1) bad('Attempt after a pass')
      try {
        observe(s, t)
      } catch (e) {
        bad(e.message)
      }
      total += t.tokens
      // Retain equality and category counters, never raw errors or task contents.
      timeline.push({
        count: s.count,
        previousEvent: s.previousEvent,
        category: s.category,
        feedback: s.feedback,
        cost: total,
      })
    }
    const passed = s.previousEvent === 'pass'
    if (v.passed !== undefined && v.passed !== passed)
      bad('Final outcome disagrees with the last attempt')
    steps += timeline.length
    tokens += total
    if (!Number.isSafeInteger(tokens) || steps > 1000000) bad('Input exceeds the replay budget')
    rows.push({ id: v.id, model: v.model, passed, timeline, total })
  }
  if (!rows.length) throw Error('The trace file is empty')
  return rows
}
const fixed = (cap) => ({ cap, signal: 'none', streak: null, from: null })
export function candidates(max) {
  const list = [fixed(null)]
  for (let i = max - 1; i >= 1; i--) list.push(fixed(i))
  for (const { cap } of [...list]) {
    for (const signal of ['feedback', 'class']) {
      for (let streak = 2; streak <= 4; streak++) {
        for (let from = streak; from < Math.min(cap ?? max, 5); from++)
          list.push({ cap, signal, streak, from })
      }
    }
  }
  return list
}
const percent = (a, b) => (b ? (100 * a) / b : null)
export function scoreRetries(rows, rule, details = false) {
  let tokens = 0,
    retries = 0,
    retryTokens = 0,
    saved = 0,
    skipped = 0,
    rescues = 0,
    lost = 0,
    passed = 0,
    affected = 0
  const missed = []
  for (const { timeline, total, id, model, passed: solved } of rows) {
    passed += +solved
    rescues += +(solved && timeline.length > 1)
    retries += timeline.length - 1
    tokens += total
    retryTokens += total - timeline[0].cost
    // Count only calls strictly after the decision. No suffix or final grade
    // reaches the live rule. Stopping on a failure can never create a success.
    for (let i = 0; i < timeline.length - 1; i++) {
      if (decide(rule, timeline[i]) !== 'stop') continue
      saved += total - timeline[i].cost
      skipped += timeline.length - i - 1
      affected++
      if (solved) {
        lost++
        if (details) missed.push({ id, model, stoppedAfter: i + 1, solvedOn: timeline.length })
      }
      break
    }
  }
  return {
    n: rows.length,
    passed,
    kept: passed - lost,
    rescues,
    lost,
    retained: percent(rescues - lost, rescues),
    tokens,
    retryTokens,
    retries,
    skipped,
    affected,
    saved,
    retrySavings: percent(saved, retryTokens),
    totalSavings: percent(saved, tokens),
    ...(details ? { missed } : {}),
  }
}
const meets = (x, retain) => x.rescues > 0 && (x.rescues - x.lost) * 100 >= retain * x.rescues
const horizon = (rows) => rows.reduce((h, r) => Math.max(h, r.timeline.length), 0)
export function fit(rows, retain) {
  if (!Number.isInteger(retain) || retain < 1 || retain > 100)
    throw Error('Use an integer retention percentage from 1 to 100')
  const options = candidates(horizon(rows)).map((rule) => ({ rule, score: scoreRetries(rows, rule) }))
  // Stable order keeps the fixed cap first on a complete tie.
  const winner = options
    .filter((x) => meets(x.score, retain))
    .sort((a, b) => b.score.saved - a.score.saved || a.score.lost - b.score.lost)[0]
  if (!winner) throw Error('Need at least one training success after a retry')
  return winner
}
export function evaluateBudget(train, test, retain = 90) {
  const ids = new Set(train.map((row) => row.id))
  const models = (rows) => [...new Set(rows.map((row) => row.model))].sort()
  if (test.some((row) => ids.has(row.id)))
    throw Error('Keep train and test problem IDs disjoint across all models')
  if (JSON.stringify(models(train)) !== JSON.stringify(models(test)))
    throw Error('Model sets differ between train and test')
  const { rule, score: training } = fit(train, retain)
  const evaluation = scoreRetries(test, rule, true)
  const byModel = [...Map.groupBy(test, (r) => r.model)].map(([model, rows]) => {
    const stats = scoreRetries(rows, rule)
    return { model, ...stats, ok: meets(stats, retain) && stats.saved > 0 }
  })
  const limits = candidates(horizon(test))
    .filter((p) => p.signal === 'none')
    .reverse()
    .map((p) => ({ cap: p.cap, ...scoreRetries(test, p) }))
  const ok = byModel.every((m) => m.ok)
  return { retain, rule, training, evaluation, byModel, limits, ok }
}
export function explainRule(r) {
  const parts = []
  if (r.cap !== null) parts.push('stop after ' + r.cap + (r.cap === 1 ? ' attempt' : ' attempts'))
  if (r.signal !== 'none')
    parts.push(
      'stop after ' +
        r.streak +
        ' consecutive failures with the same ' +
        (r.signal === 'feedback' ? 'feedback' : 'error type') +
        (r.from === r.streak ? '' : ' from attempt ' + r.from),
    )
  return parts.join(' or ') || 'keep the original retry loop'
}

// Each column counts only the requests actually made at this depth.
export function analyzeAttempts(rows, limit) {
  const max = horizon(rows)
  if (!max) throw Error('No traces')
  limit ??= Math.max(1, max - 1)
  if (!Number.isInteger(limit) || limit < 1 || limit > 64) throw Error('Limit must be between 1 and 64')
  const attempts = Array.from({ length: max }, (_, i) => ({
    attempt: i + 1,
    calls: 0,
    tokens: 0,
    passed: 0,
  }))
  for (const row of rows) {
    let prior = 0
    for (const [i, step] of row.timeline.entries()) {
      const a = attempts[i]
      a.calls++
      a.tokens += step.cost - prior
      a.passed += Number(step.previousEvent === 'pass')
      prior = step.cost
    }
  }
  return { attempts, limit, evaluation: scoreRetries(rows, fixed(limit), true) }
}
