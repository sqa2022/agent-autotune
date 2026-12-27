import { lstatSync, readFileSync, writeFileSync } from 'node:fs'
import { sha } from './pack.js'
import { assessFile } from './judge.js'
import { checkProbes, probesFor } from './stress.js'

export function selectJobs(suite, split = 'validation', id) {
  if (!['search', 'validation'].includes(split)) throw Error('Choose --split search or validation')
  const tasks = suite[split].filter((t) => id === undefined || t.id === id)
  if (!tasks.length) throw Error('Task not found in the ' + split + ' split')
  return { suite: suite.hash, split, tasks }
}

// Allowlist the fields sent across the harness boundary. Keep the solution
// commit, reference digest, private cases and additional probes on this side.
export function publicJobs({ suite, split, tasks }) {
  return tasks.map(({ id, issue, path, entry, files, source, visible }) => ({
    suite,
    split,
    id,
    issue,
    path,
    entry,
    files: files ?? {},
    source,
    visible,
  }))
}

export function writeJobs(jobs, file) {
  const text =
    publicJobs(jobs)
      .map((item) => JSON.stringify(item))
      .join('\n') + '\n'
  writeFileSync(file, text, { flag: 'wx', mode: 0o600 })
}
export function readAnswers(file) {
  const stat = lstatSync(file)
  if (!stat.isFile() || stat.size > 48 * 1024 * 1024) throw Error('Expected a JSONL file up to 48 MiB')
  return readFileSync(file, 'utf8')
    .replace(/^\uFEFF/, '')
    .split('\n')
    .flatMap((line, i) => {
      if (!line.trim()) return []
      try {
        return [JSON.parse(line)]
      } catch {
        throw Error('Invalid JSON on line ' + (i + 1))
      }
    })
}

export async function grade({ suite, split, tasks }, answers, project) {
  if (project && split === 'search') throw Error('Use --project only for validation probes')
  const sources = new Map()
  const ids = new Set(tasks.map((t) => t.id))
  for (const row of answers) {
    if (row?.suite !== suite) throw Error('Wrong or missing suite digest')
    if (!ids.has(row.id) || sources.has(row.id)) throw Error('Unexpected or repeated task ID')
    if (Object.keys(row).some((key) => !['suite', 'id', 'source'].includes(key)))
      throw Error('Only suite, id and source belong in an answer')
    if (typeof row.source !== 'string' || Buffer.byteLength(row.source) > 65536)
      throw Error('Expected a source string up to 64 KiB')
    sources.set(row.id, row.source)
  }
  const probes = split === 'validation' ? await probesFor(suite, tasks, project) : undefined
  const rows = []
  let passed = 0,
    regressions = 0,
    checks = 0
  for (const task of tasks) {
    const id = task.id,
      source = sources.get(id)
    if (source === undefined) {
      rows.push({ id, status: 'missing' })
      continue
    }
    const visible = await assessFile(task, source, 'visible')
    const hidden = await assessFile(task, source, 'hidden')
    const failure = visible.failure ?? hidden.failure
    const row = {
      id,
      sourceHash: sha(source),
      visible: visible.counts,
      hidden: hidden.counts,
      status: source === task.source ? 'unchanged' : (failure ?? 'pass'),
    }
    if (row.status === 'pass') {
      passed++
      if (probes) {
        const cases = probes.cases[id]
        if (!cases?.length) throw Error('No agreement cases for ' + id)
        row.extra = await checkProbes(task, source, cases)
        checks += row.extra.total
        if (row.extra.failed) {
          regressions++
          row.status = 'regression'
        }
      }
    }
    rows.push(row)
  }
  return {
    suite,
    split,
    total: tasks.length,
    submitted: answers.length,
    passed,
    extra: probes ? { checks, regressions } : null,
    ok: passed === tasks.length && !regressions,
    rows,
  }
}
export function compareGrades(before, after) {
  if (
    before.suite !== after.suite ||
    before.split !== after.split ||
    before.total !== after.total ||
    Boolean(before.extra) !== Boolean(after.extra) ||
    after.rows.some((r, i) => r.id !== before.rows[i].id)
  )
    throw Error('Grade both answer files on the same tasks and checks')
  const lost = [],
    gained = []
  let priorPasses = 0,
    currentPasses = 0
  for (const [i, r] of after.rows.entries()) {
    const a = before.rows[i].status === 'pass',
      b = r.status === 'pass'
    if (a) priorPasses++
    if (b) currentPasses++
    if (a && !b) lost.push(r.id)
    if (!a && b) gained.push(r.id)
  }
  const complete = before.submitted === before.total && after.submitted === after.total
  const ok = complete && currentPasses > 0 && !lost.length && !after.extra?.regressions
  return {
    ...after,
    ok,
    comparison: { complete, priorPasses, currentPasses, lost, gained, baseline: before.rows },
  }
}
export function gradeText(result) {
  const lines = [
    result.passed +
      '/' +
      result.total +
      ' passed the original tests · ' +
      result.submitted +
      ' submitted',
  ]
  if (!result.extra) lines.push('Original tests only')
  else if (!result.extra.checks) lines.push('No passing edits to check for regressions.')
  else {
    const { regressions, checks } = result.extra
    lines.push(
      checks +
        (checks === 1 ? ' extra check · ' : ' extra checks · ') +
        regressions +
        (regressions === 1 ? ' repair failed' : ' repairs failed'),
    )
  }
  for (const row of result.rows) {
    const counts = row.visible
      ? ' · public ' + row.visible.join('/') + ' · hidden ' + row.hidden.join('/')
      : ''
    lines.push(row.id + '  ' + row.status + counts)
    if (row.extra?.witness) {
      const { args, expected, actual } = row.extra.witness
      lines.push(
        '  Input ' +
          JSON.stringify(args).slice(0, 160) +
          ' expected ' +
          JSON.stringify(expected).slice(0, 160) +
          ' got ' +
          (actual.failure ?? JSON.stringify(actual.value).slice(0, 160)),
      )
    }
  }
  if (result.comparison) {
    const { complete, priorPasses, currentPasses, lost, gained } = result.comparison
    lines.push('Passing all available checks  ' + priorPasses + ' → ' + currentPasses)
    if (!complete) lines.push('Missing answers in at least one file')
    if (lost.length) lines.push('Lost  ' + lost.join(', '))
    if (gained.length) lines.push('Gained  ' + gained.join(', '))
    lines.push(result.ok ? 'Comparison passed' : 'Comparison blocked')
  }
  return lines.join('\n')
}
