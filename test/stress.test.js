import test from 'node:test'
import assert from 'node:assert/strict'
import { stableCases, stress, stressText, buildProbes } from '../src/stress.js'
import { loadSuite, readJson } from '../src/history.js'
import { invokeExport } from '../src/judge.js'
import { readEvolution, audit } from '../src/proof.js'
import { page } from '../src/compare-report.js'

test('agreement probes exclude known inputs and disagreements between revisions', async () => {
  const t = {
    source: 'export default a=>a',
    entry: 'default',
    visible: [[['foo-bar'], 'fooBar']],
    hidden: [[['ok'], 'ok']],
  }
  const fixed = 'export default a=>a.replace(/-b/,"B")'
  const extra = await stableCases(t, fixed)
  assert.ok(extra.length > 0 && extra.length <= 24)
  const seen = new Set(['foo-bar', 'ok'])
  for (const [[arg], value] of extra) {
    assert.ok(!seen.has(arg))
    seen.add(arg)
    assert.equal(value, arg)
    assert.equal(value, arg.replace(/-b/, 'B'))
  }
  await assert.rejects(buildProbes([{ ...t, id: 'x', split: 'validation' }], 'abc', '.'), /Git origin/)
})

test('all public probes have fresh inputs and the expected parent behavior', async () => {
  const cases = readJson('examples/probes.json')
  for (const name of ['history', 'runner', 'fresh']) {
    const s = await loadSuite(name)
    const item = cases.find((p) => p.suite === s.hash)
    assert.equal(item.schema, 'agent-autotune/probes-1')
    assert.deepEqual(
      Object.keys(item.cases),
      s.validation.map((t) => t.id),
    )
    for (const t of s.validation) {
      const seen = new Set([...t.visible, ...t.hidden].map(([a]) => JSON.stringify(a)))
      assert.ok(item.cases[t.id].length)
      for (const [args, value] of item.cases[t.id]) {
        const key = JSON.stringify(args)
        assert.ok(!seen.has(key))
        seen.add(key)
        assert.deepEqual(await invokeExport(t.source, t.entry, args, t.files, t.path), { value })
      }
    }
  }
})

test('an apparently passing edit loses Unicode behavior and counts only once per digest', async () => {
  const { data, dir } = readEvolution('direct4')
  const proof = await audit(data, dir)
  const result = proof.extra
  assert.equal(result.uniqueEdits, 2)
  assert.equal(result.trials.length, 4)
  assert.equal(result.flagged, 4)
  assert.equal(result.checks, 48)
  assert.equal(result.trials[0].witness.expected, 'fooÉar')
  assert.match(stressText(result), /foo-éar/)
  assert.match(page(data, proof), /Extra regression checks/)
  assert.equal(data.summary.experiment.baseline.pass, 2)
  await assert.rejects(stress({ ...data, complete: false }, proof), /Complete/)
})
test('a run without passing edits has nothing to stress', async () => {
  const { data, dir } = readEvolution('history7')
  const { extra } = await audit(data, dir)
  assert.equal(extra.checks, 0)
  assert.match(stressText(extra), /No passing/)
})
