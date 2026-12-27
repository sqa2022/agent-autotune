import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { loadPack } from '../src/pack.js'
import { readRecord } from '../src/records.js'
import { html } from '../src/report.js'
import { audit, readEvolution, recordings } from '../src/proof.js'
import { parse } from '../src/cli.js'
import { scorecard } from './scorecard.js'
import { page } from '../src/compare-report.js'
import { budgetRun, inspectLog } from '../src/retry-budget.js'
import { retryPage } from './retry-page.js'

for (const dir of ['bin', 'src', 'scripts', 'test']) {
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.js'))) {
    execFileSync(process.execPath, ['--check', join(dir, file)])
  }
}
const pack = await loadPack()
const transfer = await loadPack('transfer')
const examples = [
  'qwen3-1.7b',
  'qwen3-4b',
  'qwen3-1.7b-direct',
  'qwen3-1.7b-rewrite',
  'qwen3-4b-instruct',
]
for (const name of examples) {
  const path = `recordings/${name}.json`
  const recording = readRecord(path)
  const { rows, manifest, summary } = recording
  assert.equal(recording.recording, true)
  assert.equal(summary.complete, true)
  const extra = name.endsWith('-rewrite') || name.endsWith('-direct')
  assert.equal(manifest.pack, name.endsWith('-rewrite') ? transfer.hash : pack.hash)
  assert.equal(manifest.model.name.replace(':', '-'), name.replace(/-(?:rewrite|direct)$/, ''))
  if (name === 'qwen3-4b-instruct') {
    assert.equal(rows.length, 30)
    assert.ok(['concise', 'rewrite'].includes(summary.candidate))
    assert.ok(rows.some((r) => r.testFailure))
  } else {
    assert.equal(rows.length, extra ? 28 : 42)
    assert.equal(summary.candidate, extra ? name.split('-').at(-1) : 'concise')
  }
  assert.deepEqual(JSON.parse(readFileSync(path)).summary, summary)
  const page = html(recording)
  assert.match(page, /Recorded run/)
  assert.doesNotMatch(page, /(?:src|href)="https?:/i)
  const text = JSON.stringify(recording)
  assert.doesNotMatch(
    text,
    /(?:[A-Z]:\\\\|\/Users\/|\/home\/|@localhost|apiKey|tool_call_id|Bearer |127\.0\.0\.1)/i,
  )
  console.log(`${name} · ${rows.length} trials · ${summary.reason}`)
}

for (const id of recordings) {
  const { data, dir } = readEvolution(id)
  const raw = JSON.parse(readFileSync(join(dir, 'report.json')))
  const recipe = parse(['evolve', '--recipe', id, '--budget', '2h']).settings
  for (const key of [
    'steps',
    'width',
    'generations',
    'repeats',
    'timeout',
    'agent',
    'text',
    'partialCredit',
  ])
    assert.equal(recipe[key], data.manifest[key])
  assert.equal(recipe.model, data.manifest.model.name)
  assert.equal(recipe.reuseSearch, undefined)
  if (id === 'credit4' || id === 'fresh4') {
    if (id === 'fresh4') {
      const prior = readEvolution('credit4').data
      assert.equal(data.manifest.priorSuite, prior.manifest.suite)
      assert.deepEqual(data.selected, prior.selected)
      assert.deepEqual(data.selected, { mode: 'code' })
    }
    const original = readEvolution('text4').data
    assert.ok(data.manifest.reusedSearch)
    assert.deepEqual(
      data.rows.filter((r) => r.split === 'search'),
      original.rows.filter((r) => r.split === 'search'),
    )
    assert.ok(data.lineage.some((entry) => entry.partial > 0))
  }
  assert.equal(data.recording, true)
  assert.equal(data.complete, true)
  assert.deepEqual(raw, data)
  const proof = await audit(data, dir)
  assert.equal(proof.totals.graded, data.rows.length)
  assert.equal(proof.totals.passes, data.rows.filter((r) => r.status === 'pass').length)
  assert.deepEqual(
    existsSync(join(dir, 'edits')) ? readdirSync(join(dir, 'edits')).sort() : [],
    [...proof.changes.keys()].map((k) => k + '.txt').sort(),
  )
  assert.doesNotMatch(
    JSON.stringify(data),
    /(?:[A-Z]:\\\\|\/Users\/|\/home\/|@localhost|apiKey|tool_call_id|Bearer |127\.0\.0\.1|sessionID|private_key)/i,
  )
  const report = page(data, proof)
  assert.match(report, /Recorded comparison/)
  assert.doesNotMatch(report, /(?:src|href)="https?:/i)
  assert.equal(data.manifest.repeats, 2)
  assert.equal(
    data.manifest.validation.length,
    id === 'fresh4' ? 6 : ['runner4', 'text4', 'credit4', 'fresh4'].includes(id) ? 8 : 10,
  )
  assert.equal(
    data.manifest.timeout,
    ['runner4', 'text4', 'credit4', 'fresh4'].includes(id) ? 45000 : 60000,
  )
  assert.equal(
    data.manifest.steps,
    ['runner4', 'text4', 'credit4', 'fresh4'].includes(id) ? 4 : id.startsWith('direct') ? 3 : 6,
  )
  assert.equal(
    data.manifest.agent,
    ['runner4', 'text4', 'credit4', 'fresh4'].includes(id)
      ? 'auto'
      : id.startsWith('direct')
        ? 'ollama'
        : 'opencode',
  )
  const { graded, checks } = proof.totals
  console.log(`${id} · ${graded} files graded · ${checks} checks · ${data.summary.reason}`)
}
const report = readFileSync('docs/history.md', 'utf8').replaceAll('\r\n', '\n')
assert.ok(report.includes(await scorecard()), 'Run node scripts/scorecard.js and update docs/history.md')

const reference = readFileSync('docs/retries.md', 'utf8')
const pct = (v) => v.toFixed(2) + '%'
const fmt = (n) => n.toLocaleString('en-US')
function checkRow(...cells) {
  const row = '| ' + cells.join(' | ') + ' |'
  assert.ok(reference.includes(row), 'Check retry results in docs/retries.md · ' + row)
}
const names = [
  'Three identical errors in a row',
  'Four attempts',
  'Two identical errors from attempt four',
  'Original loop',
]
for (const [i, target] of [90, 95, 98, 100].entries()) {
  const { evaluation: x } = budgetRun({ retain: target })
  checkRow(
    target + '%',
    names[i],
    x.rescues - x.lost + '/' + x.rescues,
    x.skipped,
    fmt(x.saved),
    pct(x.retrySavings),
    pct(x.totalSavings),
  )
}
const { limits, byModel, evaluation } = budgetRun({ retain: 95 })
for (const m of limits)
  checkRow(
    m.cap ?? 5,
    fmt(m.kept),
    fmt(m.lost),
    fmt(m.skipped),
    fmt(m.saved),
    pct(m.retrySavings),
    pct(m.totalSavings),
  )
for (const m of byModel) {
  const ids = evaluation.missed.filter((x) => x.model === m.model).map((x) => x.id.split('/')[1])
  checkRow(
    m.model,
    m.rescues - m.lost + '/' + m.rescues,
    fmt(m.saved),
    pct(m.totalSavings),
    ids.join(', ') || '—',
  )
}
const { attempts } = inspectLog({ limit: 4 })
assert.deepEqual(
  attempts.slice(-2).map((a) => [a.tokens, a.passed]),
  [
    [392642, 36],
    [384052, 9],
  ],
)
const demo = retryPage()
assert.doesNotMatch(demo, /@@[A-Z]+@@|<script [^>]*src=|[A-Z]:\\\\|\/Users\/|\/home\//)
assert.ok(demo.includes("connect-src 'none'"))
for (const split of ['humaneval', 'mbpp']) {
  const rows = readFileSync('examples/retries/' + split + '.jsonl', 'utf8')
    .trim()
    .split('\n')
    .map(JSON.parse)
  for (const row of rows) {
    assert.deepEqual(Object.keys(row), ['id', 'model', 'passed', 'steps'])
    for (const step of row.steps)
      assert.deepEqual(Object.keys(step), step.same ? ['event', 'tokens', 'same'] : ['event', 'tokens'])
  }
}
console.log('Retry replay · 4 targets, 5 limits, 7 model rows and offline HTML checked')
