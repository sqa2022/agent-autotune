import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { buildProbes } from '../src/stress.js'
import { captureAll, readJson, verifySuite } from '../src/history.js'
import assert from 'node:assert/strict'

const { values } = parseArgs({ options: { fetch: { type: 'boolean' }, project: { type: 'string' } } })
const root = resolve(values.project ?? '.agent-autotune/upstream')
if (values.fetch) mkdirSync(root, { recursive: true })
for (const [name, revision] of [
  ['history', 'revisions'],
  ['runner', 'runner-revisions'],
]) {
  const spec = readJson('examples/' + revision + '.json')
  for (const { repo, repository, fix } of spec) {
    assert.match(repo, /^[a-z0-9-]+$/)
    assert.match(repository, /^[\w-]+\/[\w.-]+$/)
    assert.match(fix, /^[a-f0-9]{40}$/)
    const dir = join(root, repo)
    if (existsSync(dir)) continue
    if (!values.fetch)
      throw Error('Missing local repository ' + dir + '. To fetch public revisions, pass --fetch.')
    const git = (...args) =>
      execFileSync('git', ['-c', 'credential.helper=', '-c', 'core.hooksPath=.disabled', ...args], {
        windowsHide: true,
        stdio: 'inherit',
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      })
    console.log(repository + ' · ' + fix.slice(0, 12))
    git('init', '--quiet', '--bare', dir)
    git('-C', dir, 'fetch', '--no-tags', '--depth=2', 'https://github.com/' + repository + '.git', fix)
  }
  const packet = await captureAll(spec, root)
  const suite = await verifySuite(packet)
  assert.equal(
    JSON.stringify(packet, null, 2) + '\n',
    readFileSync('examples/' + name + '.json', 'utf8'),
  )
  const probes = await buildProbes(suite.tasks, suite.hash, root)
  assert.deepEqual(
    probes,
    readJson('examples/probes.json').find((item) => item.suite === suite.hash),
  )
  console.log(name + ' · ' + suite.tasks.length + ' tasks · ' + suite.hash)
}
