import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { listen } from '../src/wire.js'
import { evolve, verifyEvolution } from '../src/evolution.js'
import { audit } from '../src/proof.js'
import { diffRuns } from '../src/compare-runs.js'
import {
  cascades,
  attempt,
  policyId,
  selectRule,
  policyFor,
  evidence,
  propose,
  standard,
  manual,
} from '../src/policy.js'
import { compare, summary } from '../src/comparison.js'
import { page, printRun } from '../src/compare-report.js'
import { suggest } from '../src/repair.js'
import { mcpSession } from '../src/mcp.js'
const cli = resolve('bin/agent-autotune.js')
function sample(id, arm, ok, round = 1) {
  return {
    id,
    family: id,
    arm,
    round,
    status: ok ? 'pass' : 'failed-tests',
    tokens: 50,
    ms: 42,
    split: 'validation',
  }
}
test('exact sign test clusters repeated attempts and excludes ties', () => {
  const results = []
  for (const id of ['one', 'two', 'three', 'four', 'five', 'six', 'tied']) {
    for (const n of [1, 2, 3])
      results.push(sample(id, 'baseline', id === 'tied', n), sample(id, 'learned', true, n))
  }
  const s = compare(results, 'baseline', 'learned')
  assert.equal(s.wins, 18)
  assert.equal(s.paired, 21)
  assert.deepEqual(s.sign, { positive: 6, negative: 0, tied: 1, p: 0.03125 })
  results[0].status = 'pass'
  results[1].status = 'failed-tests'
  assert.equal(compare(results, 'baseline', 'learned').sign.p, 0.03125)
})
test('one loss, extra timeout, runtime error or manual win blocks a change', () => {
  const data = {
    manifest: { validation: ['a', 'b', 'c'], repeats: 2 },
    rows: [],
    complete: true,
    selected: { mode: 'exact' },
  }
  for (const id of data.manifest.validation)
    for (const n of [1, 2])
      for (const arm of ['baseline', 'manual', 'learned'])
        data.rows.push(sample(id, arm, arm === 'learned', n))
  assert.ok(summary(data).qualified)
  for (const status of ['timeout', 'client-error', 'provider-error', 'unobserved', 'no-dispatch']) {
    const stale = structuredClone(data)
    stale.rows[2].status = status
    assert.equal(summary(stale).qualified, false)
  }
  data.rows[2].status = 'no-edit'
  data.rows[0].status = 'pass'
  assert.equal(summary(data).qualified, false)
  data.rows[0].status = 'no-edit'
  for (const r of data.rows) if (r.arm === 'manual') r.status = 'pass'
  assert.equal(summary(data).qualified, false)
})
test('the learner can discover a size split, without seeing validation or arbitrary task strings', () => {
  const slices = (wins) =>
    [100, 210, 500, 605].map((bytes, i) => ({
      split: 'search',
      bytes,
      status: wins.includes(i) ? 'pass' : 'no-edit',
      tools: [],
      turns: [],
      tokens: 50,
      ms: 200,
    }))
  const entries = [
    { policy: { mode: 'file' }, rows: slices([0, 1]) },
    { policy: { mode: 'exact' }, rows: slices([2, 3]) },
  ]
  const rule = selectRule(entries)
  assert.equal(rule.mode, 'route')
  assert.equal(rule.cut, 355)
  assert.equal(policyFor(rule, { source: 'x'.repeat(355) }).mode, 'file')
  assert.equal(policyFor(rule, { source: 'λ'.repeat(178) }).mode, 'exact')
  const r = slices([])
  r[0].issue = 'sensitive input'
  const proposed = propose(standard, r, new Set(), 2)
  assert.ok(proposed.some((p) => p.policy.mode === 'range'))
  assert.doesNotMatch(JSON.stringify(proposed), /sensitive/)
  r[0].split = 'validation'
  assert.throws(() => evidence(r), /search/)
  assert.throws(() => policyFor({ mode: 'range', hints: ['unknown'] }, { source: '' }), /policy/)
  assert.equal(policyFor(manual, { source: '' }).mode, 'manual')
})

test('a fallback is selected on unresolved search cases and never on private failures alone', () => {
  const actions = [{ mode: 'exact' }, { mode: 'range' }, { mode: 'file' }]
  const make = (outcomes, weight) =>
    outcomes.map((ok, id) => ({
      id,
      split: 'search',
      bytes: 200,
      edited: true,
      visible: [+ok, 1],
      hidden: [1, 1],
      tools: [],
      turns: [],
      status: ok ? 'pass' : 'failed-tests',
      tokens: weight,
      ms: 5,
    }))
  const entries = [
    { policy: actions[0], rows: make([true, true, true, false], 50) },
    { policy: actions[1], rows: make([true, true, false, false], 10) },
    { policy: actions[2], rows: make([false, false, false, true], 100) },
  ]
  const [best] = cascades(entries, new Set(), 1)
  assert.deepEqual(best.policy.actions, [actions[0], actions[2]])
  assert.equal(attempt(best.policy, 0).mode, 'exact')
  assert.equal(attempt(best.policy, 1).mode, 'file')
  assert.equal(attempt(best.policy, 2).mode, 'file')
  assert.ok(
    cascades(entries, new Set([policyId(best.policy)]), 1).every(
      (c) => policyId(c.policy) !== policyId(best.policy),
    ),
  )
  entries[0].rows[3].visible[0] = 1
  entries[0].rows[3].hidden[0] = 0
  assert.ok(cascades(entries, new Set(), 4).every((c) => c.derivedFrom !== policyId(actions[0])))
})

async function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'evolve-'))
  const suite = join(root, 'cases.json'),
    dir = join(root, 'run')
  const tasks = ['train', 'second', 'third', 'fourth'].map((id, i) => ({
    id,
    family: id,
    split: i ? 'validation' : 'search',
    issue: 'Make the result positive.',
    path: 'lib.js',
    entry: 'default',
    source: 'export default n => n // ' + id,
    files: {},
    visible: [[[-1], 1]],
    hidden: [
      [[-987654], 987654],
      [[2], 2],
    ],
  }))
  writeFileSync(suite, JSON.stringify({ schema: 'agent-autotune/suite-1', tasks }))
  const calls = []
  const mdl = { name: 'fixture', digest: 'a'.repeat(64) }
  const app = createServer(async (req, res) => {
    let data = ''
    for await (const c of req) data += c
    if (req.url === '/api/tags') return res.end(JSON.stringify({ models: [mdl] }))
    if (req.url === '/api/version') return res.end(JSON.stringify({ version: 'test' }))
    if (req.url === '/api/generate') return res.end(JSON.stringify({ done: true }))
    assert.equal(req.url, '/api/chat')
    calls.push(data)
    const fmt = JSON.parse(data).format.properties
    const change = fmt.first
      ? { first: 1, last: 1, replacement: 'export default n => Math.abs(n)' }
      : fmt.before
        ? { before: '=> n', after: '=> n + 1' }
        : { source: 'export default n => 1' }
    res.end(
      JSON.stringify({
        done: true,
        message: { content: JSON.stringify(change) },
        eval_count: 10,
        prompt_eval_count: 10,
      }),
    )
  })
  t.after(() => {
    app.close()
    app.closeAllConnections()
    rmSync(root, { recursive: true, force: true, maxRetries: 5 })
  })
  const opt = {
    dir,
    host: await listen(app),
    suite,
    model: 'fixture',
    agent: 'ollama',
    width: 2,
    generations: 2,
    repeats: 2,
    timeout: 5000,
    steps: 2,
    budget: 30000,
    keepEdits: true,
  }
  return { root, opt, calls, mdl, tasks }
}
test('interruption, immutable search selection, audit, gate, read-only MCP and tested proposal', async (t) => {
  const { root, opt, calls, mdl, tasks } = await fixture(t)
  const abort = new AbortController()
  const partial = await evolve({
    ...opt,
    signal: abort.signal,
    progress: (s) => {
      if (s.includes('starting validation')) abort.abort()
    },
  })
  assert.equal(partial.summary.complete, false)
  assert.equal(partial.summary.qualified, false)
  const selection = readFileSync(join(opt.dir, 'selection.json'), 'utf8')
  await assert.rejects(evolve({ ...opt, resume: true, width: 1 }), /settings changed/)
  const full = await evolve({ ...opt, resume: true })
  assert.equal(readFileSync(join(opt.dir, 'selection.json'), 'utf8'), selection)
  assert.equal(full.summary.qualified, true)
  assert.equal(full.summary.experiment.wins, 6)
  const proof = await audit(full, opt.dir, opt.suite)
  assert.equal(proof.totals.graded, full.rows.length)
  assert.equal(proof.totals.passes, full.rows.filter((r) => r.status === 'pass').length)
  assert.match(page(full, proof), /Show patch/)
  assert.match(printRun(full), /Ready for a local trial/)
  assert.doesNotMatch(page(full, proof), /987654/)
  const tampered = structuredClone(full)
  tampered.selected = { mode: 'file' }
  tampered.summary.qualified = false
  assert.deepEqual(verifyEvolution(tampered).selected, full.selected)
  assert.equal(verifyEvolution(tampered).summary.qualified, true)
  tampered.rows.at(-1).policy = '000000000000'
  assert.throws(() => verifyEvolution(tampered), /planned/)
  const command = (...args) =>
    execFileSync(process.execPath, [cli, ...args], { encoding: 'utf8', windowsHide: true })
  assert.equal(JSON.parse(command('gate', opt.dir, '--json')).ok, true)
  const both = [opt.dir, opt.dir, '--suite', opt.suite, '--json']
  const delta = JSON.parse(command('compare', ...both, '--from', 'baseline', '--verify'))
  assert.equal(delta.verified, true)
  assert.equal(delta.wins, 6)
  assert.deepEqual(delta.differences, ['policy'])
  assert.throws(
    () => command('compare', ...both, '--to', 'baseline', '--fail-on-loss'),
    (e) => e.status === 2 && JSON.parse(e.stdout).losses === 6,
  )
  assert.throws(() => diffRuns(partial, full), /complete/)
  assert.throws(() => diffRuns(full, full, 'search'), /baseline/)
  for (const [key, value] of [
    ['suite', '0'.repeat(64)],
    ['timeout', 1000],
  ]) {
    assert.throws(
      () => diffRuns(full, { ...full, manifest: { ...full.manifest, [key]: value } }),
      /different/,
    )
  }
  assert.equal(
    JSON.parse(command('gate', opt.dir, '--verify', '--suite', opt.suite, '--json')).verified,
    true,
  )
  for (const change of [
    { tokens: 1 },
    { edited: false },
    { sourceHash: '1'.repeat(40) },
    { strategy: 'xyz' },
    { turns: [] },
  ]) {
    const damaged = structuredClone(full)
    Object.assign(
      damaged.rows.find((r) => r.status === 'pass'),
      change,
    )
    assert.throws(() => verifyEvolution(damaged), /evidence/)
  }
  assert.equal(
    JSON.parse(command('audit', opt.dir, '--suite', opt.suite, '--json')).graded,
    full.rows.length,
  )
  const file = 'lib.js',
    cases = join(root, 'problem.json')
  const { source, issue, visible, hidden } = tasks[3]
  writeFileSync(join(root, file), source)
  writeFileSync(cases, JSON.stringify({ issue, visible, hidden }))
  const options = { file, cases, input: opt.dir, project: root, host: opt.host }
  const mcp = mcpSession(options)
  const call = (method, params) => mcp({ jsonrpc: '2.0', id: 1, method, params })
  assert.ok((await call('tools/list')).error)
  await call('initialize', { protocolVersion: '2025-11-25' })
  assert.equal((await call('tools/list')).result.tools.length, 2)
  assert.ok((await call('tools/call', { name: 'propose_patch', arguments: { file: 'other.js' } })).error)
  const result = await call('tools/call', { name: 'propose_patch' })
  assert.equal(result.result.isError, false)
  assert.match(result.result.content[0].text, /diff --git/)
  assert.equal(readFileSync(join(root, file), 'utf8'), source)
  assert.ok(!calls.join('').includes('987654'))
  mdl.digest = 'b'.repeat(64)
  await assert.rejects(suggest(options), /changed/)
  assert.ok(!existsSync(join(opt.dir, 'run.lock')))
  const hash = full.rows.find((r) => r.edited).sourceHash
  writeFileSync(join(opt.dir, 'edits', hash + '.txt'), 'edited after trial')
  await assert.rejects(audit(full, opt.dir, opt.suite), /digest/)
})
