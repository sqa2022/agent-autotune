import { readFileSync, lstatSync, realpathSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { readEvolution } from './proof.js'
import { release } from './experiment.js'
import { environmentId } from './evolution.js'
import { executeJob } from './engines.js'
import { validEntry, assessFile } from './judge.js'
import { fileName, readJson } from './history.js'
import { describe } from './policy.js'
import { sha } from './pack.js'

// Generate one standard unified hunk without calling the user's configured Git
// diff driver. Limit context to three unchanged lines at either end.
export function unified(path, original, after) {
  fileName(path)
  if (original === after) return ''
  const lines = (s) => s.match(/[^\n]*\n|[^\n]+$/g) ?? []
  const old = lines(original),
    next = lines(after)
  let left = 0,
    right = 0
  while (left < Math.min(old.length, next.length) && old[left] === next[left]) left++
  while (right < Math.min(old.length, next.length) - left && old.at(-1 - right) === next.at(-1 - right))
    right++
  const start = Math.max(0, left - 3),
    trailing = Math.max(0, right - 3)
  const block = (list, prefix) =>
    list
      .map((line) => prefix + line + (line.endsWith('\n') ? '' : '\n\\ No newline at end of file\n'))
      .join('')
  const span = (a) => String(a.length ? start + 1 : 0) + ',' + (a.length - start - trailing)
  return (
    'diff --git a/' +
    path +
    ' b/' +
    path +
    '\n--- a/' +
    path +
    '\n+++ b/' +
    path +
    '\n@@ -' +
    span(old) +
    ' +' +
    span(next) +
    ' @@\n' +
    block(old.slice(start, left), ' ') +
    block(old.slice(left, old.length - right), '-') +
    block(next.slice(left, next.length - right), '+') +
    block(old.slice(old.length - right, old.length - trailing), ' ')
  )
}

function moduleSource(project, path) {
  let file = realpathSync(project)
  for (const part of fileName(path).split('/')) {
    file = join(file, part)
    const stat = lstatSync(file)
    if (stat.isSymbolicLink()) throw Error('Use a regular source file inside the project')
  }
  const stat = lstatSync(file)
  if (!stat.isFile() || stat.size === 0 || stat.size > 65536 || stat.nlink !== 1)
    throw Error('Expected one regular source file under 64 KiB')
  return readFileSync(file, 'utf8')
}
export function readProblem(project, path, cases) {
  if (!path || !/\.[cm]?js$/.test(path) || !cases)
    throw Error('Supply --file MODULE.js and --cases tests.json')
  const source = moduleSource(project, path)
  const { entry = 'default', issue, visible, hidden } = readJson(cases)
  if (typeof issue !== 'string' || !issue.trim() || issue.length > 1400 || !validEntry(entry))
    throw Error('Supply an issue and export name')
  const seen = new Set()
  for (const group of [visible, hidden]) {
    if (!Array.isArray(group) || group.length < 1 || group.length > 64)
      throw Error('Supply both public and private examples')
    for (const pair of group) {
      if (
        !Array.isArray(pair) ||
        pair.length !== 2 ||
        !Array.isArray(pair[0]) ||
        JSON.stringify(pair).length > 8192
      )
        throw Error('Use [arguments, expected value] pairs')
      const key = JSON.stringify(pair[0])
      if (seen.has(key)) throw Error('Duplicate input')
      seen.add(key)
    }
  }
  return {
    id: 'workspace',
    family: 'workspace',
    split: 'validation',
    path,
    entry,
    source,
    files: {},
    issue,
    visible,
    hidden,
  }
}
export async function suggest({ input, project = '.', file, cases, host, binary, signal }) {
  const { data } = readEvolution(input)
  const { manifest: m, summary, selected } = data
  if (!summary.qualified || data.recording || m.release !== release)
    throw Error('Use a qualified local run from this version')
  const task = readProblem(project, file, cases)
  const before = await assessFile(task, task.source, 'visible')
  if (!before.failure) throw Error('The public tests already pass on the current file')
  const ensure = async () => {
    const env = await environmentId({ agent: m.agent, binary, host, model: m.model.name })
    if (!isDeepStrictEqual(env.model, m.model) || env.client !== m.client)
      throw Error('Model or client changed since the comparison')
  }
  await ensure()
  const { row, source } = await executeJob({
    task,
    host,
    binary,
    agent: m.agent,
    model: m.model.name,
    round: 1,
    steps: m.steps,
    policy: selected,
    timeout: m.timeout,
    signal,
  })
  await ensure()
  if (moduleSource(project, file) !== task.source) throw Error('Source changed while testing the patch')
  const feedback =
    row.status === 'failed-tests' && row.visible[0] < row.visible[1]
      ? (await assessFile(task, source, 'visible')).message
      : undefined
  return {
    ...(feedback && { feedback }),
    policy: describe(selected),
    base: sha(task.source),
    row,
    patch: row.status === 'pass' ? unified(task.path, task.source, source) : null,
  }
}
export function savePatch(file, patch) {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, patch, { flag: 'wx', mode: 0o600 })
}
