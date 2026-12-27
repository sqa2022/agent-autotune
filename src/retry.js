// The live guard sees only the last public result and its own counters.
// The model name selects an approved deployment. It is never a feature.
export const validName = (x) =>
  typeof x === 'string' && /^[A-Za-z0-9][A-Za-z0-9@_.+/:=-]{0,159}$/.test(x)

export function signature(message) {
  if (typeof message !== 'string') throw Error('Feedback must be a string')
  return message
    .replace(/\r\n/g, '\n')
    .replace(/File "[^"\n]*", line \d+/g, 'File')
    .trim()
}
export function validateRule(rule) {
  if (
    !rule ||
    !['none', 'feedback', 'class'].includes(rule.signal) ||
    !(rule.cap === null || (Number.isInteger(rule.cap) && rule.cap >= 1 && rule.cap <= 64))
  )
    throw Error('Invalid retry rule')
  if (rule.signal === 'none') {
    if (rule.streak !== null || rule.from !== null) throw Error('Unexpected repeat threshold')
  } else if (
    !Number.isInteger(rule.streak) ||
    rule.streak < 2 ||
    !Number.isInteger(rule.from) ||
    rule.from < rule.streak ||
    rule.from >= (rule.cap ?? 65)
  )
    throw Error('Invalid repeat threshold')
  return rule
}
export function state() {
  return { count: 0, category: 0, feedback: 0, previous: null, previousEvent: null }
}
export function observe(s, { event, error, same }) {
  if (typeof event !== 'string' || !/^[a-z][a-z0-9_.-]{0,63}$/.test(event) || event === 'api_error')
    throw Error('Expected a public outcome, not an API error')
  if (
    same !== undefined &&
    (typeof same !== 'boolean' || error !== undefined || (same && (!s.count || event === 'pass')))
  )
    throw Error('Use either raw error text or a valid repeated feedback signal')
  const current = error === undefined ? '' : signature(error)
  const repeated = event !== 'pass' && (same ?? (!!current && s.previous === current))
  s.count++
  s.category = s.previousEvent === event ? s.category + 1 : 1
  s.feedback = repeated ? s.feedback + 1 : 1
  s.previous = current
  s.previousEvent = event
  return s
}
export function decide(rule, s) {
  if (s.previousEvent === 'pass') return 'pass'
  if (rule.cap !== null && s.count >= rule.cap) return 'stop'
  if (
    rule.signal !== 'none' &&
    s.count >= rule.from &&
    (rule.signal === 'class' ? s.category : s.feedback) >= rule.streak
  )
    return 'stop'
  return 'retry'
}
export function createRetryGuard(profile, model) {
  if (
    !validName(model) ||
    profile?.schema !== 'agent-autotune/retry-1' ||
    !Array.isArray(profile.models) ||
    !profile.models.includes(model)
  )
    throw Error('No verified retry profile for this model')
  const rule = validateRule({ ...profile.rule })
  const s = state()
  let closed = false
  return (result) => {
    if (closed) throw Error('Start a new guard for each task')
    const action = decide(rule, observe(s, result))
    closed = action !== 'retry'
    if (closed) s.previous = null
    return action
  }
}

// Produce a complete JSONL row without persisting prompts, answers or error text.
export function createRetryTrace(id, model) {
  if (!validName(id) || !validName(model)) throw Error('Expected a task ID and model name')
  const s = state()
  const steps = []
  return {
    record({ event, tokens, error, same }) {
      if (s.previousEvent === 'pass' || s.count >= 64) throw Error('Start a new trace for each task')
      if (!Number.isSafeInteger(tokens) || tokens < 1)
        throw Error('Expected a positive total token count')
      observe(s, { event, error, same })
      steps.push({ event, tokens, ...(s.feedback > 1 ? { same: true } : {}) })
      if (event === 'pass') s.previous = null
    },
    toJSON() {
      if (!steps.length) throw Error('An empty trace has no outcome')
      return { id, model, steps: steps.map((step) => ({ ...step })) }
    },
  }
}
