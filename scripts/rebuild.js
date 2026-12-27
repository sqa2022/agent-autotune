import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { buildProbes } from '../src/stress.js'
import { captureAll, git, readJson, verifySuite } from '../src/history.js'
import { grade, selectJobs } from '../src/exchange.js'
import assert from 'node:assert/strict'

const { values } = parseArgs({ options: { fetch: { type: 'boolean' }, project: { type: 'string' } } })
const root = resolve(values.project ?? '.agent-autotune/upstream')
if (values.fetch) mkdirSync(root, { recursive: true })
for (const [name, revision] of [
  ['history', 'revisions'],
  ['runner', 'runner-revisions'],
  ['fresh', 'fresh-revisions'],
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
  // Positive and negative controls go through the same grader as the JSONL CLI.
  for (const split of ['search', 'validation']) {
    const jobs = selectJobs(suite, split)
    const edits = jobs.tasks.map((t) => {
      const repo = join(root, spec.find((s) => s.id === t.id).repo)
      return { suite: suite.hash, id: t.id, source: git(repo, 'show', t.origin.fix + ':' + t.path) }
    })
    const fixed = await grade(jobs, edits)
    const old = await grade(
      jobs,
      edits.map((r, i) => ({ ...r, source: jobs.tasks[i].source })),
    )
    assert.equal(fixed.ok, true)
    assert.equal(old.passed, 0)
    if (split === 'validation')
      assert.equal(fixed.extra.checks, Object.values(probes.cases).flat().length)
    console.log(
      name,
      split,
      '· parent',
      old.passed + '/' + old.total,
      '· fixed',
      fixed.passed + '/' + fixed.total,
      '· extra',
      fixed.extra?.checks ?? 0,
    )
  }
  console.log(name + ' · ' + suite.tasks.length + ' tasks · ' + suite.hash)
}
