import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, writeFileSync, rmSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { verifyRecord } from '../src/records.js'
import { apply, undo } from '../src/apply.js'
import { html, reproduction, terminal } from '../src/report.js'
import { assess, select, stats } from '../src/scoring.js'
import { fingerprint, readLedger, schedule } from '../src/experiment.js'
import { profile, observed } from '../src/profiles.js'
import { parse } from '../src/cli.js'

function scratch(t) {
  const base = mkdtempSync(join(tmpdir(), 'autotune-test-'))
  t.after(() => rmSync(base, { recursive: true, force: true }))
  return base
}

function row(id, name, pass, round = 1, split = 'validation') {
  return {
    id,
    family: id,
    profile: name,
    status: pass ? 'pass' : 'no-edit',
    round,
    split,
    edited: pass,
    ms: 100,
    tokens: 100,
    applied: true,
    visible: [pass ? 1 : 0, 1],
    hidden: [pass ? 1 : 0, 1],
    errors: [],
    client: { tools: [{ tool: 'read', ok: true }] },
    turns: [{ tools: ['read'], calls: ['read'], received: [], finish: 'stop' }],
  }
}
function run(fail = ['a', 'b']) {
  const names = ['default', 'concise', 'direct']
  const rows = names.map((n) => row('screen', n, n !== 'direct', 1, 'search'))
  for (const id of ['a', 'b', 'c']) {
    for (const round of [1, 2]) {
      rows.push(row(id, 'default', !fail.includes(id), round), row(id, 'concise', true, round))
    }
  }
  const manifest = {
    schema: 1,
    mode: 'tune',
    release: '0.1.0',
    node: process.version,
    opencode: '1.19.6',
    platform: 'test',
    created: '2026-12-27',
    repeats: 2,
    planned: 15,
    validationCount: 3,
    timeout: 30000,
    steps: 5,
    model: { name: 'qwen3:1.7b', digest: 'a'.repeat(64), server: '0.40', quant: 'Q4' },
    pack: 'fixture',
    profiles: Object.fromEntries(names.map((n) => [n, profile(n)])),
    warmups: [],
  }
  return { manifest, rows }
}

test('order rotates within a round and across rounds', () => {
  const jobs = schedule(['a', 'b'], ['default', 'concise'], 2)
  assert.deepEqual(
    jobs.map((j) => j.name),
    ['default', 'concise', 'concise', 'default', 'concise', 'default', 'default', 'concise'],
  )
})
test('validation scores cannot influence selection', () => {
  const { rows } = run()
  rows.push(...Array(100).fill(row('leak', 'direct', true)))
  assert.equal(select(rows, ['concise', 'direct']), 'concise')
})
test('missing usage falls back to time consistently for the whole ranking', () => {
  const rows = ['concise', 'direct', 'serial'].map((name, i) => ({
    ...row('s', name, true, 1, 'search'),
    tokens: [1, 10, null][i],
    ms: [30, 10, 20][i],
  }))
  assert.equal(select(rows, ['concise', 'direct', 'serial']), 'direct')
  assert.equal(select(rows, ['serial', 'concise', 'direct']), 'direct')
})

test('holdout wins are counted by distinct task, not by repeat', () => {
  const data = verifyRecord(run(['a']))
  assert.equal(data.summary.wins, 2)
  assert.equal(data.summary.distinct, 1)
  assert.equal(data.summary.recommend, false)
  assert.equal(verifyRecord(run()).summary.recommend, true)
})
test('an incomplete split, a regression or a client error blocks a patch', () => {
  const { rows, manifest } = run()
  assert.equal(assess(manifest, rows.slice(0, -1), 'concise', false).recommend, false)
  rows[rows.length - 1].status = 'timeout'
  assert.equal(assess(manifest, rows, 'concise', true).recommend, false)
  rows[rows.length - 1].status = 'pass'
  rows[3].status = 'client-error'
  assert.equal(assess(manifest, rows, 'concise', true).recommend, false)
})
test('efficiency requires complete usage, full passes and a latency guard', () => {
  const data = run([])
  const trial = data.rows.filter((r) => r.profile === 'concise')
  for (const item of trial) item.tokens = 80
  assert.equal(verifyRecord(data).summary.recommend, true)
  trial[2].tokens = null
  assert.equal(verifyRecord(data).summary.recommend, false)
  trial[2].tokens = 80
  trial[2].ms = 1000
  assert.equal(verifyRecord(data).summary.recommend, false)
})
test('cost per success includes failed attempts and missing usage is unknown', () => {
  const rows = [row('a', 'default', false), row('b', 'default', true)]
  assert.equal(stats(rows).tokensPerPass, 200)
  rows[0].tokens = null
  assert.equal(stats(rows).tokensPerPass, null)
  assert.equal(stats([]).msPerPass, null)
})
test('wire evidence is required across the whole profile', () => {
  const r = { tools: ['read'], promptApplied: true, effort: 'none' }
  assert.equal(observed('concise', []), false)
  assert.equal(observed('direct', [r]), true)
  assert.equal(observed('direct', [r, { ...r, effort: null }]), false)
  assert.equal(observed('concise', [r, { tools: [] }]), true)
})
test('resume identity ignores timestamps and includes weights and steps', () => {
  const { manifest } = run()
  assert.equal(
    fingerprint(manifest),
    fingerprint({ ...manifest, created: 'tomorrow', warmups: [{ ms: 330 }] }),
  )
  assert.notEqual(fingerprint(manifest), fingerprint({ ...manifest, steps: 6 }))
  assert.notEqual(
    fingerprint(manifest),
    fingerprint({ ...manifest, model: { ...manifest.model, digest: 'b' } }),
  )
})
test('recover a partial last write but refuse damaged inner records', (t) => {
  const path = join(scratch(t), 'ledger')
  writeFileSync(path, '{"a":1}\n{"b"')
  assert.deepEqual(readLedger(path), [{ a: 1 }])
  assert.equal(readFileSync(path, 'utf8'), '{"a":1}\n')
  writeFileSync(path, '{"a":1}\n{bad}\n')
  assert.throws(() => readLedger(path))
})
test('reports reject stale decisions, changed profiles and repeated rows', () => {
  const data = run([])
  data.summary = { recommend: true }
  assert.equal(verifyRecord(data).summary.recommend, false)
  const injected = structuredClone(data)
  injected.manifest.profiles.concise.prompt = 'different'
  assert.throws(() => verifyRecord(injected), /profile/)
  data.rows[5] = data.rows[3]
  assert.throws(() => verifyRecord(data), /duplicate/)
})
test('a grader failure travels with the task and cannot mark a passing file', () => {
  const data = run()
  data.rows[3].testFailure = 'load-error'
  assert.match(html(data), /load-error/)
  assert.match(reproduction(data).md, /load-error/)
  data.rows[3].testFailure = 'private test text'
  assert.throws(() => verifyRecord(data), /trial data/)
  delete data.rows[3].testFailure
  data.rows[4].testFailure = 'unexpected-value'
  assert.throws(() => verifyRecord(data), /trial data/)
})
test('preview, exclusive install and undo never alter an existing config', (t) => {
  const dir = scratch(t)
  const path = join(dir, 'opencode.json')
  writeFileSync(path, '{}')
  const preview = apply(run(), dir, false)
  assert.ok(!existsSync(preview.file))
  const result = apply(run(), dir, true)
  assert.match(readFileSync(result.file, 'utf8'), /model: ollama\/qwen3:1.7b/)
  assert.throws(() => apply(run(), dir, true), /exists/)
  assert.ok(undo(dir, false).file)
  assert.ok(existsSync(result.file))
  undo(dir, true)
  assert.ok(!existsSync(result.file))
  assert.equal(readFileSync(path, 'utf8'), '{}')
})
test('refuse edited files, recordings, disqualified runs, path conflicts and YAML injection', (t) => {
  const dir = scratch(t)
  assert.throws(() => apply({ ...run(), recording: true }, dir, true), /qualifying/)
  assert.throws(() => apply(run([]), dir, true), /qualifying/)
  const bad = run()
  bad.manifest.steps = '5\npermission: allow'
  assert.throws(() => apply(bad, dir, true), /limits/)
  const { file } = apply(run(), dir, true)
  writeFileSync(file, 'personal edit')
  assert.throws(() => undo(dir, true), /changed/)
  assert.equal(readFileSync(file, 'utf8'), 'personal edit')
  const second = join(dir, 'other')
  mkdirSync(second)
  writeFileSync(join(second, '.opencode'), 'existing')
  assert.throws(() => apply(run(), second, true), /directory/)
})
test('self-contained HTML escapes report fields and marks recordings', () => {
  const d = run()
  d.recording = true
  d.manifest.opencode = '</script><img src=x onerror=alert(1)>'
  const output = html(d)
  assert.ok(!output.includes('<img'))
  assert.match(output, /Recorded run/)
  assert.match(output, /default-src 'none'/)
  assert.match(terminal(verifyRecord(run())), /4 recovered/)
})
test('CLI rejects ambiguous choices, missing limits and accidental writes', () => {
  for (const args of [
    'tune --model qwen3',
    'tune --budget 2m --model m --resume',
    'check --write --model m',
    'tune --budget 3m --profiles concise,concise --model m',
    'tune --budget 2m --model m --steps 0',
    'probe --model m --timeout 100h',
    'check --timeout -1',
    'apply',
    'report x y',
    'apply x --profile direct',
  ])
    assert.throws(() => parse(args.split(' ')), args)
  assert.equal(parse(['tune', '--budget', '30m', '--model', 'x']).settings.budget, 1800000)
})
