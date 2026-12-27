import { isDeepStrictEqual } from 'node:util'
import { join } from 'node:path'
import { fileName, git, readJson } from './history.js'
import { sha } from './pack.js'
import { invokeExport } from './judge.js'

// Keep each mutation small. Only argument values change, never the oracle.
function* variants(value, depth = 0) {
  if (depth > 3) return
  if (typeof value === 'string') {
    yield value.replace(/([_. /-])([a-z])/gi, '$1é')
    yield value.replace(/[a-z]/i, 'Ω')
    yield ''
    yield ' ' + value + ' '
    yield value.toUpperCase()
    yield value.toLowerCase()
    yield value + '0'
    yield value.replace(/[-_]/g, '_')
    yield value.replace(/\//g, '\\')
    yield value.replace(/\r?\n/g, '\r\n')
    yield value + '\n'
    yield value + value
  } else if (typeof value === 'number') {
    for (const x of [0, -value, value + 1, value - 1, 0.5]) yield x
  } else if (typeof value === 'boolean') yield !value
  else if (value && typeof value === 'object') {
    if (Array.isArray(value)) {
      yield [...value].reverse()
      yield value.slice(1)
    }
    for (const key of Object.keys(value).slice(0, 5)) {
      for (const v of variants(value[key], depth + 1)) {
        const copy = structuredClone(value)
        copy[key] = v
        yield copy
      }
    }
  }
}
function candidates(t) {
  const args = [...t.visible, ...t.hidden].map(([a]) => a)
  const seen = new Set(args.map((a) => JSON.stringify(a)))
  const queues = args.map((a) => {
    const changes = []
    for (const [i, value] of a.entries()) {
      let count = 0
      for (const x of variants(value)) {
        changes.push(a.with(i, x))
        if (changes.length === 64) return changes
        if (++count === 16) break
      }
    }
    return changes
  })
  const output = []
  // Round-robin the seeds so the first or longest example cannot crowd out the rest.
  for (let i = 0; i < 64 && output.length < 96; i++) {
    for (const q of queues) {
      if (!q[i]) continue
      const s = JSON.stringify(q[i])
      if (!seen.has(s) && s.length <= 4096) {
        seen.add(s)
        output.push(q[i])
        if (output.length === 96) break
      }
    }
  }
  return output
}
const run = (t, source, args) => invokeExport(source, t.entry, args, t.files, t.path)
export async function stableCases(t, fixed) {
  const cases = []
  for (const args of candidates(t)) {
    const a = await run(t, t.source, args)
    if (a.failure) continue
    const b = await run(t, fixed, args)
    if (!isDeepStrictEqual(a, b)) continue
    if (
      !isDeepStrictEqual(b, await run(t, fixed, args)) ||
      !isDeepStrictEqual(a, await run(t, t.source, args))
    )
      continue
    cases.push([args, a.value])
    if (cases.length === 24) break
  }
  return cases
}
export async function buildProbes(tasks, suite, project) {
  const cases = {}
  for (const t of tasks) {
    if (t.split !== 'validation') continue
    const { repository, fix, fixedHash } = t.origin ?? {}
    if (
      !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(fix) ||
      (repository && !/^[\w-]+\/[\w-][\w.-]*$/.test(repository))
    )
      throw Error('Need a Git origin for ' + t.id)
    const dir = repository ? join(project, repository.split('/')[1]) : project
    const fixed = git(dir, 'show', fix + ':' + fileName(t.path))
    if (sha(fixed) !== fixedHash) throw Error(t.id + ' reference digest mismatch')
    cases[t.id] = await stableCases(t, fixed)
  }
  return { schema: 'agent-autotune/probes-1', suite, cases }
}
export async function checkProbes(task, source, cases) {
  let failed = 0,
    witness = null
  for (const [args, expected] of cases) {
    const actual = await run(task, source, args)
    if (actual.failure || !isDeepStrictEqual(actual.value, expected)) {
      failed++
      witness ??= { args, expected, actual }
    }
  }
  return { total: cases.length, failed, witness }
}
export async function probesFor(hash, tasks, project) {
  return project
    ? await buildProbes(tasks, hash, project)
    : readJson(new URL('../examples/probes.json', import.meta.url)).find((item) => item.suite === hash)
}
export async function stress(data, proof, project) {
  if (!data.complete) throw Error('Complete the run before stress testing')
  const hash = data.manifest.suite
  const probes = await probesFor(hash, proof.tasks.values(), project)
  if (!probes) throw Error('Supply --project with the original Git repositories')
  const saved = new Map(),
    trials = []
  for (const r of data.rows) {
    if (r.split !== 'validation' || r.status !== 'pass') continue
    const task = proof.tasks.get(r.id),
      key = r.id + '/' + r.sourceHash
    const cases = probes.cases[r.id]
    if (!cases?.length) throw Error('No new agreement cases for ' + r.id)
    if (!saved.has(key)) {
      const source = proof.changes.get(r.sourceHash)
      saved.set(key, await checkProbes(task, source, cases))
    }
    trials.push({ id: r.id, round: r.round, arm: r.arm, sourceHash: r.sourceHash, ...saved.get(key) })
  }
  const checks = Array.from(saved.values()).reduce((sum, s) => sum + s.total, 0)
  return { uniqueEdits: saved.size, checks, flagged: trials.filter((t) => t.failed).length, trials }
}
export function stressText(result) {
  const n = result.trials.length
  if (!n) return 'No passing validation edits to check.'
  const lines = [
    result.flagged +
      ' of ' +
      n +
      ' passing attempts failed extra checks. ' +
      result.checks +
      ' checks across ' +
      result.uniqueEdits +
      ' distinct edits.',
  ]
  const printed = new Set()
  for (const t of result.trials) {
    if (!t.witness || printed.has(t.id + '/' + t.sourceHash)) continue
    printed.add(t.id + '/' + t.sourceHash)
    const { args, expected, actual } = t.witness
    const short = (v) => JSON.stringify(v).slice(0, 180)
    lines.push(
      t.id + ' ' + t.sourceHash.slice(0, 10) + ' · ' + t.failed + '/' + t.total + ' failed',
      '  Input     ' + short(args),
      '  Expected  ' + short(expected),
      '  Received  ' + (actual.failure ?? short(actual.value)),
    )
  }
  return lines.join('\n')
}
