import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createRetryGuard, createRetryTrace, signature } from 'agent-autotune/retry'
import { parseTraces, analyzeAttempts, evaluateBudget, fit } from '../src/retry-analysis.js'
import { budgetRun, inspectLog } from '../src/retry-budget.js'

const profile = (rule, models = ['m']) => ({ schema: 'agent-autotune/retry-1', models, rule })
const attempt = (event = 'fail', tokens = 10) => ({ event, tokens })
const trial = (id, steps, model = 'm') => ({ id, model, steps })
const encode = (rows) => rows.map((row) => JSON.stringify(row)).join('\n') + '\n'
const parse = (rows) => parseTraces(encode(rows))
const fail = attempt()
const pass = attempt('pass')
const original = [trial('a', [fail, pass]), trial('b', [fail, fail, fail]), trial('c', [pass])]
const tracePath = 'examples/retries/mbpp.jsonl'
const traces = readFileSync(tracePath, 'utf8').trim().split('\n').map(JSON.parse)
const reference = [
  [90, 'feedback', null, 3, 3, 23, 480042, 365, false],
  [95, 'none', 4, null, null, 9, 384052, 234, true],
  [98, 'feedback', null, 2, 4, 6, 273510, 192, false],
  [100, 'none', null, null, null, 0, 0, 0, false],
]

test('attempt costs are incremental, including failed tasks and excluding unmade requests', () => {
  const x = analyzeAttempts(parse(original), 2)
  assert.deepEqual(x.attempts, [
    { attempt: 1, calls: 3, tokens: 30, passed: 1 },
    { attempt: 2, calls: 2, tokens: 20, passed: 1 },
    { attempt: 3, calls: 1, tokens: 10, passed: 0 },
  ])
  assert.equal(x.evaluation.saved, 10)
  assert.equal(x.evaluation.lost, 0)
  const y = analyzeAttempts(parse(original), 1).evaluation
  assert.deepEqual(y.missed, [{ model: 'm', id: 'a', stoppedAfter: 1, solvedOn: 2 }])
  assert.equal(y.saved, 30)
  assert.equal(y.retrySavings, 100)
  assert.equal(y.totalSavings, 50)
  assert.equal(analyzeAttempts(parse([original[2]])).evaluation.retrySavings, null)
  assert.equal(inspectLog({ model: 'Gemini-2.5-Pro', limit: 4 }).evaluation.lost, 0)
  assert.throws(() => inspectLog({ model: 'unknown' }), /No traces/)
})
test('reject incomplete or ambiguous traces without printing private messages', () => {
  for (const steps of [
    [],
    new Array(65).fill(fail),
    [pass, fail],
    [attempt('api_error')],
    [attempt('X')],
    [attempt('fail', 0)],
    [attempt('fail', 1.1)],
    [attempt('fail', Number.MAX_SAFE_INTEGER), pass],
    [{ ...fail, same: true }],
    [fail, { ...pass, same: true }],
    [fail, { ...fail, same: false, error: 'hidden' }],
  ]) {
    assert.throws(() => parse([trial('x', steps)]), /Line 1/)
  }
  assert.throws(() => parse([{ ...original[0], passed: false }]), /outcome/)
  assert.throws(() => parse([trial('<script>', [fail])]), /Line 1/)
  assert.throws(() => parse([original[0], original[0]]), /Line 2/)
  assert.throws(() => parseTraces('\n  '), /empty/)
  assert.throws(
    () => parseTraces('{"password":"sample-secret"'),
    (e) => !e.message.includes('sample-secret') && /Line 1/.test(e.message),
  )
  assert.equal(parseTraces('\ufeff' + encode(original).replaceAll('\n', '\r\n')).length, 3)
})
test('training needs retry successes, matching model names and disjoint task IDs', () => {
  const rows = parse(original)
  assert.throws(() => fit([rows.at(-1)], 90), /training success/)
  assert.throws(() => fit(rows, 101), /percentage/)
  assert.throws(() => evaluateBudget(rows, parse([trial('a', [pass], 'other')])), /disjoint/)
  assert.throws(() => evaluateBudget(rows, parse([trial('d', [pass], 'other')])), /Model sets/)
  const result = evaluateBudget(rows, parse([trial('z', [fail, fail, fail])]))
  assert.equal(result.evaluation.saved, 10)
  assert.equal(result.evaluation.retained, null)
  assert.equal(result.ok, false)
  assert.equal(evaluateBudget(rows, parse([trial('z', [fail, pass])])).ok, false)
  assert.equal(evaluateBudget(rows, parse([trial('z', [fail, fail, pass])])).ok, false)
})
test('trace recorder keeps feedback equality but discards messages, paths and prompts', () => {
  const trace = createRetryTrace('job/3', 'm')
  assert.throws(() => trace.toJSON(), /empty/)
  const error = 'File "private.py", line 8\r\nIndexError'
  trace.record({ ...fail, error, prompt: 'secret' })
  trace.record({ ...fail, error: 'File "new.py", line 109\nIndexError' })
  trace.record({ ...fail, error: 'File "new.py", line 109\nTypeError' })
  trace.record(pass)
  const json = JSON.stringify(trace)
  assert.doesNotMatch(json, /python|private|\.py|Error|secret/)
  assert.deepEqual(JSON.parse(json), trial('job/3', [fail, { ...fail, same: true }, fail, pass]))
  assert.deepEqual(
    parseTraces(json),
    parse([trial('job/3', [{ ...fail, error }, { ...fail, error }, { ...fail, error: 'new' }, pass])]),
  )
  assert.throws(() => trace.record(fail), /new trace/)
  assert.throws(() => createRetryTrace('../path', 'm'))
  assert.throws(() => createRetryTrace('j', 'm').record({ event: 'x', tokens: -4 }))
  assert.equal(signature('  File "x", line 42\n  '), 'File')
})
test('guards reset streaks on new feedback, prefer a pass at the cap and reject reuse', () => {
  const p = profile({ cap: 5, signal: 'feedback', streak: 2, from: 3 })
  const check = createRetryGuard(p, 'm')
  p.rule.from = 2
  assert.deepEqual(
    ['a', 'a', 'b', 'c', 'c'].map((error) => check({ event: 'fail', error })),
    ['retry', 'retry', 'retry', 'retry', 'stop'],
  )
  assert.throws(() => check(fail), /new guard/)
  const raw = createRetryGuard(p, 'm')
  assert.deepEqual(
    ['', '', 'new', 'new'].map((error) => raw({ event: 'fail', error })),
    ['retry', 'retry', 'retry', 'stop'],
  )
  const cap = createRetryGuard(profile({ cap: 2, signal: 'none', streak: null, from: null }), 'm')
  assert.equal(cap(fail), 'retry')
  assert.equal(cap(pass), 'pass')
  const cls = createRetryGuard(profile({ cap: null, signal: 'class', streak: 2, from: 2 }), 'm')
  assert.deepEqual(
    ['a', 'b', 'b'].map((event) => cls({ event })),
    ['retry', 'retry', 'stop'],
  )
  assert.throws(() => createRetryGuard(p, 'other'), /model/)
  assert.throws(() => createRetryGuard({ ...p, schema: 'bad' }, 'm'), /profile/)
  for (const rule of [
    { ...p.rule, signal: 'other' },
    { ...p.rule, from: 6 },
    { ...p.rule, cap: 0 },
    { ...p.rule, signal: 'none' },
  ]) {
    assert.throws(() => createRetryGuard(profile(rule), 'm'))
  }
})
test('JSONL round trip, per-model hold and exclusive export through the public command', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'retry-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }))
  const run = (...args) =>
    spawnSync(process.execPath, ['bin/agent-autotune.js', 'retries', ...args], { encoding: 'utf8' })
  const train = join(dir, 'train.jsonl'),
    held = join(dir, 'held.jsonl'),
    out = join(dir, 'budget.json')
  const args = ['--train', train, '--test', held, '--out', out, '--json']
  writeFileSync(train, encode(original))
  writeFileSync(held, encode([trial('d', [fail, fail, pass])]))
  assert.equal(run(...args).status, 2)
  assert.equal(existsSync(out), false)
  writeFileSync(held, encode([trial('d', [fail, pass]), trial('e', [fail, fail, fail])]))
  const result = run(...args)
  assert.equal(result.status, 0, result.stderr)
  const saved = JSON.parse(readFileSync(out))
  assert.equal(saved.input.test, JSON.parse(result.stdout).input.test)
  assert.equal(saved.rule.cap, 2)
  const guard = createRetryGuard(saved, 'm')
  assert.deepEqual([guard(fail), guard(fail)], ['retry', 'stop'])
  assert.equal(run(...args).status, 1)
  assert.deepEqual(JSON.parse(readFileSync(out)), saved)
  assert.equal(run('--check').status, 2)
  assert.equal(run('--retain', '95', '--check').status, 0)
  for (const bad of [
    ['--train', train],
    ['--out', out],
    [train, '--check'],
    ['--limit', '0'],
    [train, held],
    ['--retain', '101'],
    ['--test', ''],
  ])
    assert.equal(run(...bad).status, 1)
  const single = run(held, '--limit', '2', '--json')
  assert.equal(JSON.parse(single.stdout).evaluation.saved, 10)
})
const plans = reference.map(([retain]) => budgetRun({ retain }))
test('frozen rules reproduce the cost and exact lost tasks using only the prefix seen by a live guard', () => {
  for (const [i, result] of plans.entries()) {
    const { retain, rule, training, evaluation: x, ok, byModel } = result
    assert.deepEqual(
      [retain, rule.signal, rule.cap, rule.streak, rule.from, x.lost, x.saved, x.skipped, ok],
      reference[i],
    )
    assert.deepEqual(
      [training.n, training.rescues, x.n, x.passed, x.rescues, x.tokens, x.retryTokens],
      [1148, 119, 1799, 1574, 387, 3069642, 1863241],
    )
    const missed = []
    let saved = 0
    const p = profile(
      rule,
      byModel.map((m) => m.model),
    )
    for (const { model, id, steps, passed } of traces) {
      const check = createRetryGuard(p, model)
      for (const [j, { event, same }] of steps.entries()) {
        if (check({ event, same }) !== 'stop') continue
        saved += steps.slice(j + 1).reduce((sum, t) => sum + t.tokens, 0)
        if (passed) missed.push({ model, id, stoppedAfter: j + 1, solvedOn: steps.length })
        break
      }
    }
    assert.equal(saved, x.saved)
    assert.deepEqual(missed, x.missed)
  }
  assert.deepEqual(
    plans[0].byModel.filter((m) => !m.ok).map((m) => m.model),
    ['Llama-4-Scout-17B'],
  )
})
const python = process.platform === 'win32' ? 'python' : 'python3'
const missing = spawnSync(python, ['--version']).status !== 0
test(
  'Python guard matches every replay and omits raw error text',
  { skip: missing && !process.env.CI },
  () => {
    const profiles = plans.map((p) =>
      profile(
        p.rule,
        p.byModel.map((m) => m.model),
      ),
    )
    const results = JSON.parse(
      execFileSync(python, ['-B', 'test/retry_parity.py'], {
        input: JSON.stringify(profiles),
        encoding: 'utf8',
      }),
    )
    assert.deepEqual(
      results,
      plans.map(({ evaluation: x }) => ({ skipped: x.skipped, saved: x.saved, missed: x.missed })),
    )
  },
)
