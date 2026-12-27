import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import { parse } from '../src/cli.js'
import { loadSuite } from '../src/history.js'
import { readEvolution } from '../src/proof.js'
import { selectJobs, publicJobs, grade, gradeText, compareGrades } from '../src/exchange.js'

const suite = await loadSuite()
const selected = selectJobs(suite, 'validation', 'camelcase')
function saved(name, id) {
  const { data, dir } = readEvolution(name)
  const item = data.rows.find((r) => r.id === id && r.status === 'pass')
  return {
    id,
    suite: suite.hash,
    source: readFileSync(join(dir, 'edits', item.sourceHash + '.txt'), 'utf8'),
  }
}
test('public harness jobs exclude the fix, grader and hidden cases', () => {
  const jobs = publicJobs(selectJobs(suite))
  assert.equal(jobs.length, 10)
  for (const job of jobs) {
    assert.deepEqual(Object.keys(job), [
      'suite',
      'split',
      'id',
      'issue',
      'path',
      'entry',
      'files',
      'source',
      'visible',
    ])
    assert.equal(job.suite, suite.hash)
    assert.equal(job.split, 'validation')
    assert.ok(job.visible.length)
  }
  assert.equal(selectJobs(suite, 'search').tasks.length, 4)
  assert.throws(() => selectJobs(suite, 'search', 'camelcase'), /not found/)
  assert.throws(() => selectJobs(suite, 'all'), /split/)
  assert.throws(() => parse(['export']), /--out/)
  assert.throws(() => parse(['grade']), /arguments/)
  assert.equal(parse(['grade', 'in.jsonl', '--task', 'camelcase']).input, 'in.jsonl')
})
test('external jobs distinguish original passes, regressions and missing answers', async () => {
  const result = await grade(selected, [saved('direct4', 'camelcase')])
  assert.equal(result.passed, 1)
  assert.equal(result.ok, false)
  assert.equal(result.rows[0].status, 'regression')
  assert.deepEqual(result.extra, { checks: 24, regressions: 1 })
  assert.match(gradeText(result), /foo-éar/)
  const partial = await grade(selectJobs(suite), [saved('direct7', 'replace-string')])
  assert.equal(partial.ok, false)
  assert.equal(partial.submitted, 1)
  assert.equal(partial.passed, 1)
  assert.equal(partial.rows.filter((r) => r.status === 'missing').length, 9)
  const win = await grade(selectJobs(suite, 'validation', 'replace-string'), [
    saved('direct7', 'replace-string'),
  ])
  assert.equal(win.ok, true)
  assert.ok(win.extra.checks > 0)
})
test('external jobs reject forged grading metadata, wrong suites and duplicate attempts', async () => {
  const row = saved('direct4', 'camelcase')
  for (const bad of [
    { ...row, suite: 'wrong' },
    { ...row, source: 42 },
    { ...row, id: 'wrong' },
    { ...row, status: 'pass' },
    { ...row, source: 'é'.repeat(34000) },
    null,
  ]) {
    await assert.rejects(grade(selected, [bad]))
  }
  await assert.rejects(grade(selected, [row, row]), /repeated/)
  const result = await grade(selected, [{ ...row, source: 'throw new Error("broken")' }])
  assert.equal(result.passed, 0)
  assert.equal(result.rows[0].status, 'load-error')
  assert.equal(result.ok, false)
  assert.equal((await grade(selected, [])).ok, false)
})
test('search and custom suites report missing regression coverage explicitly', async () => {
  const search = selectJobs(suite, 'search')
  assert.equal((await grade(search, [])).extra, null)
  await assert.rejects(grade(search, [], '.'), /validation/)
  const result = await grade({ ...selected, suite: 'private' }, [
    { ...saved('direct4', 'camelcase'), suite: 'private' },
  ])
  assert.equal(result.extra, null)
  assert.match(gradeText(result), /Original tests only/)
})
test('CI compares all answers and blocks lost repairs, empty wins and incomplete baselines', async () => {
  const tasks = selectJobs(suite, 'validation', 'replace-string')
  const answer = saved('direct7', 'replace-string')
  const pass = await grade(tasks, [answer])
  const bad = await grade(tasks, [{ ...answer, source: tasks.tasks[0].source }])
  const none = await grade(tasks, [])
  const gained = compareGrades(bad, pass)
  assert.equal(gained.ok, true)
  assert.deepEqual(gained.comparison.gained, ['replace-string'])
  const lost = compareGrades(pass, bad)
  assert.equal(lost.ok, false)
  assert.match(gradeText(lost), /Lost\s+replace-string/)
  assert.equal(compareGrades(none, pass).ok, false)
  assert.equal(compareGrades(bad, bad).ok, false)
  assert.equal(compareGrades(pass, pass).ok, true)
  assert.throws(() => compareGrades(pass, { ...pass, suite: 'other' }), /same tasks/)
})
