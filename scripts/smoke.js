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
  for (const [i, model] of ['qwen3:1.7b', 'qwen3:4b'].entries()) {
    const data = JSON.parse(run('demo', '--model', model, '--json', '--out', 'demo-' + i))
    assert.equal(data.recording, true)
    assert.equal(data.manifest.model.name, model)
    assert.ok(existsSync(data.html))
    assert.match(readFileSync(data.html, 'utf8'), /Recorded run/)
  }
  console.log(`${pack.filename} · ${pack.size} bytes · offline install and both demos passed`)
} finally {
  rmSync(temp, { recursive: true, force: true, maxRetries: 5 })
}
