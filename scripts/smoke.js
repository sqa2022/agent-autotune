import { execFileSync, spawnSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'

// npm supplies a portable path to its CLI on all three systems.
const npm = process.env.npm_execpath
if (!npm) throw Error('Use npm run smoke.')
const temp = mkdtempSync(join(tmpdir(), 'autotune-package-'))
try {
  const pack = JSON.parse(
    execFileSync(
      process.execPath,
      [npm, 'pack', '--ignore-scripts', '--pack-destination', temp, '--json'],
      { encoding: 'utf8' },
    ),
  )[0]
  const archive = resolve(temp, pack.filename)
  execFileSync(process.execPath, [
    npm,
    'install',
    '--prefix',
    temp,
    '--ignore-scripts',
    '--offline',
    '--no-fund',
    '--no-audit',
    archive,
  ])
  const bin = join(temp, 'node_modules', 'agent-autotune', 'bin', 'agent-autotune.js')
  const run = (...args) =>
    execFileSync(process.execPath, [bin, ...args], { cwd: temp, encoding: 'utf8' })
  assert.equal(JSON.parse(run('validate', '--json')).tasks, 8)
  const cost = JSON.parse(run('retries', '--limit', '4', '--json'))
  assert.equal(cost.evaluation.lost, 9)
  assert.equal(cost.evaluation.saved, 384052)
  assert.equal(JSON.parse(run('retries', '--retain', '95', '--json', '--check')).ok, true)
  const sample = join(temp, 'node_modules', 'agent-autotune', 'examples', 'retries')
  run(
    'retries',
    '--retain',
    '95',
    '--train',
    join(sample, 'humaneval.jsonl'),
    '--test',
    join(sample, 'mbpp.jsonl'),
    '--out',
    'loop.json',
  )
  const sdk = `import {createRetryGuard,createRetryTrace} from 'agent-autotune/retry'
  import {readFileSync} from 'node:fs'
  import assert from 'node:assert/strict'
  const model='Gemini-2.5-Pro'
  const guard=createRetryGuard(JSON.parse(readFileSync('loop.json')),model)
  const trace=createRetryTrace('job',model)
  const actions=[]
  for(let i=0;i<4;i++){
    const step={event:'fail',error:'secret',tokens:12}
    trace.record(step)
    actions.push(guard(step))
  }
  assert.deepEqual(actions,['retry','retry','retry','stop'])
  console.log(JSON.stringify(trace))`
  writeFileSync(join(temp, 'client.mjs'), sdk)
  const row = execFileSync(process.execPath, ['client.mjs'], { cwd: temp, encoding: 'utf8' })
  assert.doesNotMatch(row, /secret/)
  writeFileSync(join(temp, 'trial.jsonl'), row)
  assert.equal(JSON.parse(run('retries', 'trial.jsonl', '--limit', '2', '--json')).evaluation.saved, 24)
  assert.ok(existsSync(join(sample, '..', 'retry_guard.py')))
  assert.ok(existsSync(join(sample, '..', '..', 'src', 'retry.d.ts')))
  assert.ok(!pack.files.some((f) => /__pycache__|\.pyc$/.test(f.path)))
  const batch = JSON.parse(run('export', '--out', 'batch.jsonl', '--json'))
  assert.equal(batch.tasks, 10)
  const jobs = readFileSync(join(temp, 'batch.jsonl'), 'utf8').trim().split('\n').map(JSON.parse)
  assert.ok(jobs.every((t) => !('hidden' in t) && !('origin' in t)))
  const answers = jobs.map(({ id, suite, source }) => JSON.stringify({ id, suite, source }))
  writeFileSync(join(temp, 'answers.jsonl'), answers.join('\n'))
  assert.throws(
    () => run('grade', 'answers.jsonl', '--json'),
    (e) => e.status === 2 && JSON.parse(e.stdout).passed === 0 && JSON.parse(e.stdout).submitted === 10,
  )
  assert.throws(
    () => run('grade', 'answers.jsonl', '--against', 'answers.jsonl', '--json'),
    (e) => e.status === 2 && JSON.parse(e.stdout).comparison.currentPasses === 0,
  )
  const demo = JSON.parse(run('demo', '--json'))
  assert.equal(demo.manifest.partialCredit, true)
  assert.equal(demo.manifest.model.name, 'qwen3:4b-instruct')
  assert.match(readFileSync(demo.html, 'utf8'), /Recorded comparison/)
  assert.equal(demo.complete, true)
  const book = JSON.parse(run('demo', '--all', '--out', 'collection', '--json'))
  assert.equal(book.recordings.length, 8)
  const combined = readFileSync(book.html, 'utf8')
  assert.equal(combined.match(/<template id="run-/g).length, 7)
  assert.equal(combined.match(/<script>/g).length, 1)
  for (const id of book.recordings) assert.ok(combined.includes('<option value="' + id + '">'))
  for (const id of [
    'history4',
    'history7',
    'direct4',
    'direct7',
    'runner4',
    'text4',
    'credit4',
    'fresh4',
  ]) {
    const data = JSON.parse(run('demo', '--recording', id, '--json', '--out', id))
    assert.equal(data.complete, true)
    assert.equal(data.recording, true)
    const html = readFileSync(data.html, 'utf8')
    assert.match(html, /cases rechecked/)
    assert.doesNotMatch(html, /<script [^>]*src=/)
    const proof = JSON.parse(run('audit', id, '--json'))
    assert.equal(proof.graded, data.rows.length)
    assert.equal(proof.complete, true)
    assert.throws(
      () => run('gate', id, '--json'),
      (e) => e.status === 2 && !JSON.parse(e.stdout).ok,
    )
  }
  assert.throws(
    () => run('stress', 'direct4', '--json'),
    (e) => e.status === 2 && JSON.parse(e.stdout).flagged === 4,
  )
  assert.throws(
    () => run('stress', 'history7', '--json'),
    (e) => e.status === 3 && JSON.parse(e.stdout).checks === 0,
  )
  assert.throws(
    () => run('gate', 'fresh4', '--against', 'credit4', '--json'),
    (e) => e.status === 2 && JSON.parse(e.stdout).verified && !JSON.parse(e.stdout).local,
  )
  const diff = JSON.parse(
    run('compare', 'history4', 'direct4', '--from', 'baseline', '--verify', '--json'),
  )
  assert.equal(diff.paired, 20)
  assert.equal(diff.verified, true)
  const request = (id, method, params) => JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'
  const mcp = spawnSync(process.execPath, [bin, 'mcp', 'runner4'], {
    input:
      request(1, 'initialize', { protocolVersion: '2025-11-25' }) +
      request(null, 'notifications/initialized', {}) +
      request(2, 'tools/list', {}) +
      request(3, 'tools/call', { name: 'comparison', arguments: {} }),
    timeout: 20000,
    cwd: temp,
    encoding: 'utf8',
    windowsHide: true,
  })
  assert.equal(mcp.status, 0, mcp.stderr)
  const messages = mcp.stdout
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
    .sort((a, b) => a.id - b.id)
  assert.equal(messages[0].result.serverInfo.name, 'agent-autotune')
  assert.deepEqual(
    messages[1].result.tools.map((t) => t.name),
    ['comparison'],
  )
  assert.equal(JSON.parse(messages[2].result.content[0].text).recording, true)
  for (const [i, model] of ['qwen3:1.7b', 'qwen3:4b', 'qwen3:4b-instruct'].entries()) {
    const data = JSON.parse(
      run(
        'demo',
        ...(i === 2 ? ['--recording', 'instruct'] : ['--model', model]),
        '--json',
        '--out',
        'demo-' + i,
      ),
    )
    assert.equal(data.recording, true)
    assert.equal(data.manifest.model.name, model)
    assert.ok(existsSync(data.html))
    assert.match(readFileSync(data.html, 'utf8'), /Recorded run/)
  }
  for (const name of ['direct', 'rewrite']) {
    const data = JSON.parse(run('demo', '--profile', name, '--json', '--out', name))
    assert.equal(data.recording, true)
    assert.equal(data.summary.candidate, name)
    assert.ok(existsSync(data.html))
  }
  assert.equal(JSON.parse(run('validate', '--pack', 'transfer', '--json')).tasks, 8)
  console.log(
    `${pack.filename} · ${pack.size} bytes · offline install, retry guard, thirteen demos, external answers, MCP, comparison and regrading passed`,
  )
} finally {
  rmSync(temp, { recursive: true, force: true, maxRetries: 5 })
}
