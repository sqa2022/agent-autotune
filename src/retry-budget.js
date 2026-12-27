import { readFileSync, lstatSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { parseTraces, evaluateBudget, analyzeAttempts, explainRule } from './retry-analysis.js'

function load(file) {
  const path = file instanceof URL ? fileURLToPath(file) : file
  const info = lstatSync(path)
  if (!info.isFile() || info.size > 64 * 1024 * 1024)
    throw Error('Choose a regular JSONL file up to 64 MiB')
  const raw = readFileSync(path, 'utf8')
  return { rows: parseTraces(raw), digest: createHash('sha256').update(raw).digest('hex') }
}
export function budgetRun({ train, test, retain = 90, out } = {}) {
  if ((train !== undefined && !train) || (test !== undefined && !test) || (out !== undefined && !out))
    throw Error('Supply nonempty file names')
  if (Boolean(train) !== Boolean(test)) throw Error('Supply both --train and --test')
  if (out && !train) throw Error('Export a policy only from your own train and test files')
  const a = load(train ?? new URL('../examples/retries/humaneval.jsonl', import.meta.url))
  const b = load(test ?? new URL('../examples/retries/mbpp.jsonl', import.meta.url))
  const result = evaluateBudget(a.rows, b.rows, retain)
  result.input = { train: a.digest, test: b.digest }
  if (out && result.ok) {
    const profile = {
      schema: 'agent-autotune/retry-1',
      models: result.byModel.map((m) => m.model),
      rule: result.rule,
      retain,
      input: result.input,
    }
    writeFileSync(out, JSON.stringify(profile, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
    result.written = true
  }
  return result
}
const pct = (v) => (v === null ? '—' : v.toFixed(2) + '%')
export function budgetText(data) {
  const { training: a, evaluation: x, byModel, limits, rule } = data
  const out = [
    'Training   ' + a.n + ' traces · ' + data.retain + '% minimum rescue retention',
    'Rule       ' + explainRule(rule),
    'Test       ' + x.n + ' traces · ' + x.kept + ' of ' + x.passed + ' successes kept',
    'Rescues    ' + (x.rescues - x.lost) + ' of ' + x.rescues + ' retained (' + pct(x.retained) + ')',
    'Skipped    ' +
      x.skipped +
      ' calls · ' +
      x.saved.toLocaleString('en-US') +
      ' tokens (' +
      pct(x.retrySavings) +
      ' of retry tokens, ' +
      pct(x.totalSavings) +
      ' overall)',
    'Lost       ' + x.lost + ' successes',
    '',
    'Model                   Rescues     Retry tokens saved    Lost',
  ]
  for (const m of byModel)
    out.push(
      m.model.padEnd(24) +
        pct(m.retained).padEnd(12) +
        pct(m.retrySavings).padEnd(22) +
        m.lost +
        (m.ok ? '' : '  hold'),
    )
  out.push('', 'Fixed limit             Rescues     Retry tokens saved    Lost')
  for (const x of limits)
    out.push(
      (x.cap === null ? 'Original' : String(x.cap)).padEnd(24) +
        pct(x.retained).padEnd(12) +
        pct(x.retrySavings).padEnd(22) +
        x.lost,
    )
  out.push(
    '',
    data.ok
      ? 'PASS · Each model met the target and saved tokens.'
      : 'HOLD · At least one model missed the target, lacked rescues or saved no tokens.',
  )
  if (data.written) out.push('Saved retry profile.')
  return out.join('\n')
}

export function inspectLog({ file, limit, model } = {}) {
  const data = load(file ?? new URL('../examples/retries/mbpp.jsonl', import.meta.url))
  const rows = model === undefined ? data.rows : data.rows.filter((row) => row.model === model)
  if (!rows.length) throw Error('No traces for this model')
  return { ...analyzeAttempts(rows, limit), input: data.digest }
}
const number = (n) => n.toLocaleString('en-US')
export function attemptText({ attempts, limit, evaluation: x }) {
  const lines = [
    number(x.n) + ' runs · ' + number(x.tokens) + ' tokens · ' + number(x.passed) + ' successes',
    '',
    'Attempt    Calls       Tokens    New passes   Tokens / pass',
  ]
  for (const a of attempts)
    lines.push(
      String(a.attempt).padStart(7) +
        number(a.calls).padStart(9) +
        number(a.tokens).padStart(13) +
        number(a.passed).padStart(14) +
        (a.passed ? number(Math.round(a.tokens / a.passed)) : '—').padStart(16),
    )
  lines.push(
    '',
    'Limit ' +
      limit +
      ' · ' +
      number(x.skipped) +
      ' calls skipped · ' +
      number(x.saved) +
      ' tokens saved (' +
      pct(x.totalSavings) +
      ' overall)',
    number(x.kept) + ' of ' + number(x.passed) + ' successes kept · ' + number(x.lost) + ' lost',
  )
  if (x.lost) lines.push('Use --json to see the missed tasks.')
  return lines.join('\n')
}
