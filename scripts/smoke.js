import { execFileSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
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
  const demo = JSON.parse(run('demo', '--json'))
  assert.equal(demo.manifest.model.name, 'qwen3:4b-instruct')
  assert.match(readFileSync(demo.html, 'utf8'), /nested-items/)
  for (const [i, model] of ['qwen3:1.7b', 'qwen3:4b', 'qwen3:4b-instruct'].entries()) {
    const data = JSON.parse(run('demo', '--model', model, '--json', '--out', 'demo-' + i))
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
  console.log(`${pack.filename} · ${pack.size} bytes · offline install and five demos passed`)
} finally {
  rmSync(temp, { recursive: true, force: true, maxRetries: 5 })
}
