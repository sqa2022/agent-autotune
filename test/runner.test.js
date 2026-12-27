import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { loadSuite, builtinSuite } from '../src/history.js'
import { plan, identity, verifyHoldout } from '../src/evolution.js'
import { policyId } from '../src/policy.js'
import { failureStage, failures } from '../src/comparison.js'
import { parse } from '../src/cli.js'
import { invokeExport, validEntry } from '../src/judge.js'

test('the runner protocol uses eight new repositories without changing search', async () => {
  const primary = await loadSuite()
  const extra = await loadSuite('runner')
  assert.deepEqual(primary.search, extra.search)
  assert.equal(extra.validation.length, 8)
  assert.equal(builtinSuite(extra.hash), 'runner')
  assert.ok(
    !extra.validation.some((t) =>
      primary.tasks.some((x) => x.origin.repository === t.origin.repository),
    ),
  )
  assert.equal(new Set(extra.tasks.map((t) => t.origin.repository)).size, 12)
  const protocol = readFileSync('docs/runner-protocol.md', 'utf8')
  assert.ok(protocol.includes(extra.hash))
})

test('the planner can select a structured interface or keep native edits', async () => {
  const suite = await loadSuite('runner')
  for (const best of ['default', 'range', 'file', 'exact']) {
    const m = identity({ agent: 'auto' }, suite, { width: 3, generations: 2, repeats: 2 })
    const g = plan(m)
    let n = g.next()
    const formats = new Set()
    while (!n.value.freeze) {
      const { task, policy, generation } = n.value
      if (generation === 1) formats.add(policy.mode)
      const pass = policy.mode === best
      n = g.next({
        id: task.id,
        split: 'search',
        status: pass ? 'pass' : 'no-edit',
        edited: pass,
        tools: [],
        turns: [],
        ms: 10,
        tokens: 12,
        visible: [Number(pass), 1],
        hidden: [Number(pass), 1],
        bytes: task.bytes,
      })
    }
    assert.deepEqual(formats, new Set(['exact', 'file', 'range']))
    const { selected, lineage } = n.value
    assert.equal(selected.mode, best)
    assert.equal(new Set(lineage.map((e) => e.id)).size, lineage.length)
    assert.ok(!lineage.some((c) => c.policy.actions?.some((a) => a.mode === 'default')))
    for (const job of g) {
      if (job.arm === 'learned') assert.equal(policyId(job.policy), policyId(selected))
      assert.equal(job.split, 'validation')
    }
  }
})

test('failure breakdown counts misses once at the last observable stage', () => {
  const timeout = { status: 'timeout', ms: 17, tools: [{ cause: 'permission' }] }
  assert.equal(failureStage(timeout), 'Timeout')
  const result = {
    status: 'failed-tests',
    edited: true,
    ms: 12,
    tools: [{ cause: 'text-mismatch' }],
    visible: [1, 1],
    hidden: [0, 3],
  }
  assert.equal(failureStage(result), 'Hidden test')
  assert.equal(failureStage({ ...result, status: 'no-edit', edited: false }), 'Text mismatch')
  assert.deepEqual(failures([timeout, timeout, result, { status: 'pass' }]), [
    { stage: 'Timeout', n: 2, ms: 34 },
    { stage: 'Hidden test', n: 1, ms: 12 },
  ])
})

test('named CommonJS exports work without interpolating an identifier into code', async () => {
  assert.deepEqual(await invokeExport('exports.f=n=>n+1', 'commonjs.f', [4]), { value: 5 })
  assert.equal(validEntry('commonjs.f'), true)
  for (const key of ['commonjs.', 'commonjs.f()', 'commonjs.f.x', 'a.b', 'x[2]', ''])
    assert.equal(validEntry(key), false)
})
test('CLI validates new runner, recording and verification arguments', () => {
  for (const args of [
    'evolve --agent bad --model m --budget 20s',
    'compare a',
    'compare a b c',
    'demo --recording foo',
    'demo --recording runner4 --model other',
    'gate a --suite runner',
  ]) {
    assert.throws(() => parse(args.split(' ')))
  }
  const opts = parse(
    'evolve --model m --budget 1m --agent auto --suite runner --steps 4 --timeout 45s --width 3'.split(
      ' ',
    ),
  )
  assert.equal(opts.settings.agent, 'auto')
  assert.equal(opts.settings.suite, 'runner')
  assert.equal(opts.settings.width, 3)
  assert.equal(opts.settings.timeout, 45000)
  assert.equal(parse(['compare', 'a', 'b', '--fail-on-loss']).other, 'b')
})
test('recipes start a fresh search with explicit limits and local model choice', () => {
  const o = parse(['evolve', '--recipe', 'runner4', '--budget', '45m', '--model', 'other']).settings
  assert.equal(o.agent, 'auto')
  assert.equal(o.model, 'other')
  assert.equal(o.suite, 'runner')
  assert.equal(o.width, 3)
  assert.equal(o.steps, 4)
  assert.equal(o.timeout, 45000)
  assert.equal(o.reuseSearch, undefined)
  const q = parse([
    'evolve',
    '--recipe',
    'history7',
    '--suite',
    'private.json',
    '--budget',
    '5m',
  ]).settings
  assert.equal(q.model, 'qwen2.5-coder:7b')
  assert.equal(q.suite, 'private.json')
  assert.throws(
    () => parse(['evolve', '--recipe', 'history7', '--timeout', '30s', '--budget', '50m']),
    /either/,
  )
  assert.throws(() => parse(['evolve', '--recipe', 'other', '--budget', '50m']), /recording/)
  assert.throws(() => parse(['evolve', '--recipe', 'direct4']), /time limit/)
})
test('the fresh suite keeps all of its validation repositories out of earlier comparisons', async () => {
  const fresh = await loadSuite('fresh')
  assert.equal(builtinSuite(fresh.hash), 'fresh')
  assert.equal(fresh.validation.length, 6)
  assert.equal(new Set(fresh.validation.map((t) => t.origin.repository)).size, 6)
  for (const prior of ['history', 'runner']) verifyHoldout(await loadSuite(prior), fresh)
  assert.ok(readFileSync('docs/fresh-protocol.md', 'utf8').includes(fresh.hash))
  assert.throws(
    () => parse(['evolve', '--model', 'm', '--prior-suite', 'runner', '--budget', '1m']),
    /reuse-search/,
  )
})
