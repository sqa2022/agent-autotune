import { readFileSync, existsSync, lstatSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { readJson, loadSuite, builtinSuite } from './history.js'
import { verifyEvolution, verifyHoldout } from './evolution.js'
import { pairs } from './comparison.js'
import { release } from './experiment.js'
import { sha } from './pack.js'
import { assessFile } from './judge.js'
import { stress } from './stress.js'
import { policyFor } from './policy.js'

export const recordings = new Set([
  'history4',
  'history7',
  'direct4',
  'direct7',
  'runner4',
  'text4',
  'credit4',
  'fresh4',
])
export function evolutionFile(input) {
  if (recordings.has(input))
    return fileURLToPath(new URL('../recordings/' + input + '/report.json', import.meta.url))
  return input.endsWith('.json') ? input : join(input, 'report.json')
}
export function readEvolution(input) {
  const file = evolutionFile(input)
  const d = readJson(file)
  const data = verifyEvolution(d)
  if (recordings.has(input) && !data.recording) throw Error('Invalid recording')
  return { data, dir: dirname(file) }
}
function checkSaved(dir, row) {
  const key = row.sourceHash
  if (!/^[a-f0-9]{64}$/.test(key)) throw Error('Invalid edit hash')
  const base = join(dir, 'edits')
  const path = join(base, key + '.txt')
  if (!lstatSync(base, { throwIfNoEntry: false })?.isDirectory() || !existsSync(path))
    throw Error('Missing saved edits. Run evolve with --keep-edits.')
  const stat = lstatSync(path)
  if (!stat.isFile() || stat.size > 65536) throw Error('Unexpected edit file')
  const source = readFileSync(path, 'utf8')
  if (sha(source) !== key) throw Error('Saved edit digest mismatch')
  return source
}

export async function audit(data, dir, suitePath) {
  const d = verifyEvolution(data)
  const suite = await loadSuite(suitePath ?? builtinSuite(d.manifest.suite))
  if (suite.hash !== d.manifest.suite) throw Error('Suite mismatch. Specify the original --suite.')
  const changes = new Map()
  const tasks = new Map(suite.tasks.map((t) => [t.id, t]))
  const descriptors = [...d.manifest.search, ...d.manifest.validation]
  const ordered = [...suite.search, ...suite.validation]
  if (
    descriptors.length !== tasks.size ||
    descriptors.some((t, i) => {
      const task = ordered[i]
      return (
        !task ||
        t.id !== task.id ||
        t.source !== sha(task.source) ||
        task.family !== t.family ||
        t.bytes !== Buffer.byteLength(task.source) ||
        t.visible !== task.visible.length ||
        t.hidden !== task.hidden.length
      )
    })
  )
    throw Error('Suite metadata mismatch')
  let graded = 0,
    passes = 0,
    edits = 0,
    checks = 0
  for (const r of d.rows) {
    const task = tasks.get(r.id)
    if (r.arm === 'learned' && policyFor(d.selected, task).mode !== r.strategy)
      throw Error('Learned branch mismatch')
    if (!r.edited && r.sourceHash !== sha(task.source) && r.sourceHash !== sha(''))
      throw Error('Unaccounted file change')
    if (r.edited && r.sourceHash === sha(task.source)) throw Error('Expected an edit')
    const source = r.edited ? checkSaved(dir, r) : r.sourceHash === sha('') ? '' : task.source
    const visible = await assessFile(task, source, 'visible')
    const hidden = await assessFile(task, source, 'hidden')
    if (
      !isDeepStrictEqual(visible.counts, r.visible) ||
      !isDeepStrictEqual(hidden.counts, r.hidden) ||
      (visible.failure ?? hidden.failure) !== r.failure
    )
      throw Error(r.id + ' — saved test results disagree with QuickJS')
    if (r.edited) {
      changes.set(r.sourceHash, source)
      edits++
    }
    if (r.status === 'pass') passes++
    checks += task.visible.length + task.hidden.length
    graded++
  }
  const proof = { tasks, changes, totals: { graded, checks, edits, uniqueFiles: changes.size, passes } }
  if (d.complete && (!suitePath || ['history', 'runner', 'fresh'].includes(suitePath)))
    proof.extra = await stress(d, proof)
  return proof
}

// Confirm a frozen choice with a second validation split, without pooling
// successes across the split used during development and the later retest.
export async function confirmTransfer(before, after, priorSuite, suite) {
  const prior = verifyEvolution(before.data),
    next = verifyEvolution(after.data)
  if (!prior.complete || !next.complete || next.manifest.priorSuite !== prior.manifest.suite)
    throw Error('Expected a completed retest linked to the earlier suite')
  const settings = (d) => {
    const m = { ...d.manifest }
    for (const k of ['validation', 'suite', 'priorSuite', 'reusedSearch']) delete m[k]
    return [m, d.rows.filter((r) => r.split === 'search'), d.selected]
  }
  if (!isDeepStrictEqual(settings(prior), settings(next)))
    throw Error('Retest requires the same model, settings, search rows and selected editor')
  const first = await audit(prior, before.dir, priorSuite)
  const second = await audit(next, after.dir, suite)
  function partition({ tasks }) {
    const all = [...tasks.values()]
    return {
      tasks: all,
      search: all.filter((t) => t.split === 'search'),
      validation: all.filter((t) => t.split === 'validation'),
    }
  }
  verifyHoldout(partition(first), partition(second))
  function score(d, proof) {
    const { baseline, challenger, sign } = d.summary.experiment
    const lost = pairs(d.rows)
      .filter((p) => p.outcome === 'lost')
      .map(({ id, round }) => ({ id, round }))
    return {
      qualified: d.summary.qualified,
      reason: d.summary.reason,
      baseline: baseline.pass,
      learned: challenger.pass,
      n: baseline.n,
      sign,
      lost,
      regressions: proof.extra?.trials.filter((t) => t.arm === 'learned' && t.failed).length ?? null,
    }
  }
  const initial = score(prior, first),
    retest = score(next, second)
  const reproduced = [initial, retest].every((s) => s.qualified && !s.regressions)
  const local = [prior, next].every((d) => !d.recording && d.manifest.release === release)
  return { initial, retest, verified: true, reproduced, local, ok: local && reproduced }
}

export function transferText(result) {
  const lines = ['Verified the same search and editor on separate validation sets.']
  for (const [id, s] of [
    ['Initial', result.initial],
    ['Retest', result.retest],
  ]) {
    lines.push(id + '  ' + s.baseline + '/' + s.n + ' → ' + s.learned + '/' + s.n + ' · ' + s.reason)
    if (s.regressions) lines.push('Extra checks flagged ' + s.regressions + ' selected attempts.')
    if (s.regressions === null) lines.push('Original tests only.')
    for (const lost of s.lost) lines.push('Lost  ' + lost.id + ' · round ' + lost.round)
  }
  if (!result.local) lines.push('Only local runs from this release can be adopted.')
  lines.push(result.ok ? 'PASS' : 'HOLD')
  return lines.join('\n')
}
