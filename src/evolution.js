import { appendFileSync, existsSync, mkdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { arch, platform } from 'node:os'
import { release, save, readLedger, warmup, schedule } from './experiment.js'
import {
  standard,
  manual,
  rank,
  evidence,
  propose,
  policyId,
  selectRule,
  partialScore,
  describe,
  cascades,
} from './policy.js'
import { isText, textProposals } from './text-edit.js'
import { executeJob } from './engines.js'
import { version } from './opencode.js'
import { inventory } from './wire.js'
import { loadSuite, readJson } from './history.js'
import { sha } from './pack.js'
import { summary } from './comparison.js'

const digest = (t) => ({
  id: t.id,
  family: t.family,
  bytes: Buffer.byteLength(t.source),
  source: sha(t.source),
  visible: t.visible.length,
  hidden: t.hidden.length,
})
export async function environmentId({ agent, binary, host, model }) {
  return {
    agent,
    client: agent === 'ollama' ? release : version(binary),
    model: await inventory(host, model),
  }
}
export function identity(env, suite, opt) {
  return {
    schema: 'agent-autotune/evolution-1',
    release,
    ...env,
    platform: platform() + '-' + arch(),
    node: process.version,
    suite: suite.hash,
    search: suite.search.map(digest),
    validation: suite.validation.map(digest),
    ...(opt.text && { text: true }),
    ...(opt.partialCredit && { partialCredit: true }),
    generations: opt.generations,
    width: opt.width,
    steps: opt.steps,
    repeats: opt.repeats,
    timeout: opt.timeout,
  }
}

// Pure replay uses the same planner as live runs. It has no access to any
// validation outcome until the selected policy has been frozen.
export function* plan(manifest) {
  const { search, validation, repeats, width, generations } = manifest
  const tried = new Set()
  const entries = []
  let parent
  for (let generation = 0; generation <= generations; generation++) {
    const candidates =
      generation === 0
        ? [{ policy: standard, why: 'Unmodified setup' }]
        : propose(parent.policy, parent.rows, tried, width)
    if (manifest.agent === 'auto' && generation === 1) {
      const formats = ['exact', 'range', 'file'].slice(0, width)
      candidates.splice(
        0,
        candidates.length,
        ...formats.map((mode) => ({
          policy: { mode },
          why: 'Send the source directly to Ollama using a structured ' + mode + ' edit',
          evidence: evidence(parent.rows),
        })),
      )
    }
    if (manifest.agent !== 'opencode' && generation >= 2) {
      const pool =
        manifest.agent === 'auto' ? entries.filter((c) => c.policy.mode !== 'default') : entries
      const next = [
        ...(manifest.text ? textProposals(pool, tried) : []),
        ...cascades(
          pool.filter((c) => !isText(c.policy.mode)),
          tried,
          width,
        ),
      ].slice(0, width)
      candidates.splice(0, candidates.length, ...next, ...candidates.slice(0, width - next.length))
    }
    if (!candidates.length) break
    const batch = candidates.map((c) => ({
      ...c,
      parent: generation ? (c.derivedFrom ?? policyId(parent.policy)) : null,
      generation,
      rows: [],
    }))
    for (const c of batch) tried.add(policyId(c.policy))
    for (const { task, name: c, round } of schedule(search, batch, 1)) {
      const row = yield { task, policy: c.policy, round, generation, arm: 'search', split: 'search' }
      c.rows.push(row)
    }
    entries.push(...batch)
    parent = rank(entries)[0]
  }
  const selected = selectRule(entries, manifest.partialCredit)
  const fallback =
    manifest.partialCredit && !entries.some((e) => e.rows.some((r) => r.status === 'pass'))
  const arms = { baseline: standard, manual, learned: selected }
  const lineage = entries.map(({ rows, ...rest }) => ({
    ...rest,
    id: policyId(rest.policy),
    cost: rank([{ rows }])[0].cost,
    ...(fallback && { partial: partialScore(rows) }),
  }))
  yield { freeze: true, selected, lineage }
  for (const { task, name, round } of schedule(validation, Object.keys(arms), repeats)) {
    yield { task, policy: arms[name], round, generation: null, arm: name, split: 'validation' }
  }
}

function checkManifest(m) {
  if (
    m?.schema !== 'agent-autotune/evolution-1' ||
    (m.partialCredit !== undefined && m.partialCredit !== true) ||
    (m.reusedSearch !== undefined && !/^[a-f0-9]{64}$/.test(m.reusedSearch)) ||
    (m.priorSuite !== undefined &&
      (!m.reusedSearch || m.priorSuite === m.suite || !/^[a-f0-9]{64}$/.test(m.priorSuite))) ||
    (m.text !== undefined && (m.text !== true || m.agent !== 'auto' || m.generations < 2)) ||
    !['opencode', 'ollama', 'auto'].includes(m.agent) ||
    !/^[\w.-]+(?:\/[\w.-]+)*(?::[\w.-]+)?$/.test(m.model?.name) ||
    !/^[a-f0-9]{64}$/.test(m.model?.digest) ||
    !/^[a-f0-9]{64}$/.test(m.suite)
  )
    throw Error('Invalid environment')
  for (const [key, min, max] of [
    ['repeats', 1, 10],
    ['steps', 2, 12],
    ['width', 1, 4],
    ['generations', 1, 8],
    ['timeout', 1000, 86400000],
  ]) {
    if (!Number.isInteger(m[key]) || m[key] < min || m[key] > max) throw Error('Invalid ' + key)
  }
  const ids = new Set(),
    families = new Map()
  for (const group of ['search', 'validation']) {
    if (!Array.isArray(m[group]) || !m[group].length || m[group].length > 120)
      throw Error('Invalid split')
    for (const t of m[group]) {
      if (
        ![t.id, t.family].every((s) => typeof s === 'string' && /^[a-z0-9][a-z0-9-]{0,54}$/.test(s)) ||
        ids.has(t.id) ||
        (families.has(t.family) && families.get(t.family) !== group) ||
        !/^[a-f0-9]{64}$/.test(t.source) ||
        ![t.visible, t.hidden, t.bytes].every((x) => Number.isSafeInteger(x) && x >= 1) ||
        t.bytes > 65536
      )
        throw Error('Invalid case metadata')
      ids.add(t.id)
      families.set(t.family, group)
    }
  }
}
function checkRow(job, r) {
  const t = job?.task
  if (
    !t ||
    r.id !== t.id ||
    r.bytes !== t.bytes ||
    r.family !== t.family ||
    r.split !== job.split ||
    r.generation !== job.generation ||
    r.round !== job.round ||
    r.policy !== policyId(job.policy) ||
    r.arm !== job.arm
  )
    throw Error('Trial differs from the planned schedule')
  if (
    !Number.isSafeInteger(r.ms) ||
    r.ms < 0 ||
    (r.tokens !== null && (!Number.isSafeInteger(r.tokens) || r.tokens < 1)) ||
    ![
      'pass',
      'timeout',
      'no-edit',
      'failed-tests',
      'client-error',
      'provider-error',
      'no-call',
      'no-dispatch',
      'unobserved',
    ].includes(r.status) ||
    !Array.isArray(r.turns) ||
    !Array.isArray(r.tools) ||
    !['visible', 'hidden'].every(
      (k) =>
        Array.isArray(r[k]) &&
        r[k].length === 2 &&
        r[k][1] === t[k] &&
        Number.isSafeInteger(r[k][0]) &&
        r[k][0] >= 0 &&
        r[k][0] <= t[k],
    )
  )
    throw Error('Invalid trial data')
  const chosen =
    job.policy.mode === 'route'
      ? t.bytes <= job.policy.cut
        ? job.policy.small
        : job.policy.large
      : job.policy
  const total =
    r.turns.length && r.turns.every((turn) => Number.isSafeInteger(turn.tokens) && turn.tokens > 0)
      ? r.turns.reduce((n, turn) => n + turn.tokens, 0)
      : null
  const failed = r.visible[0] !== t.visible || r.hidden[0] !== t.hidden
  if (
    r.tokens !== total ||
    r.strategy !== chosen.mode ||
    typeof r.edited !== 'boolean' ||
    r.tools.some((x) => typeof x.ok !== 'boolean' || typeof x.tool !== 'string') ||
    r.turns.some(
      (x) =>
        ![x.calls, x.received, x.tools].every(
          (a) => Array.isArray(a) && a.every((k) => typeof k === 'string'),
        ),
    ) ||
    r.edited !== (r.sourceHash !== t.source && r.sourceHash !== sha('')) ||
    failed !== Boolean(r.failure) ||
    (r.status === 'no-edit' && r.edited) ||
    (r.status === 'failed-tests' && (!r.edited || !failed)) ||
    (r.status === 'pass' && !r.turns.some((x) => x.calls.length))
  )
    throw Error('Inconsistent trial evidence')
  if (
    !/^[a-f0-9]{64}$/.test(r.sourceHash) ||
    (r.status === 'pass' &&
      (!r.edited ||
        t.source === r.sourceHash ||
        r.failure ||
        r.visible[0] !== t.visible ||
        r.hidden[0] !== t.hidden ||
        !r.tools.some((t) => t.ok && ['checks_change', 'edit', 'write'].includes(t.tool))))
  )
    throw Error('Invalid repair evidence')
}
function replay(manifest, rows, onFreeze = () => {}) {
  checkManifest(manifest)
  if (
    manifest.reusedSearch &&
    sha(JSON.stringify(rows.filter((row) => row.split === 'search'))) !== manifest.reusedSearch
  )
    throw Error('Reused search digest mismatch')
  const iterator = plan(manifest)
  let current = iterator.next()
  let frozen = {}
  function advance(row) {
    checkRow(current.value, row)
    current = iterator.next(row)
    if (current.value?.freeze) {
      const { selected, lineage } = current.value
      frozen = { selected, lineage }
      onFreeze(frozen)
      current = iterator.next()
    }
  }
  for (const row of rows) advance(row)
  if (manifest.reusedSearch && !frozen.selected) throw Error('Reused search is incomplete')
  return {
    advance,
    get next() {
      return current.value
    },
    get frozen() {
      return frozen
    },
    get complete() {
      return current.done
    },
  }
}
export function verifyEvolution(input) {
  const { manifest, rows } = input
  if (!Array.isArray(rows)) throw Error('Missing trial ledger')
  const p = replay(manifest, rows)
  const result = {
    manifest,
    rows,
    ...p.frozen,
    complete: p.complete,
    ...(input.recording === true && { recording: true }),
  }
  return { ...result, summary: summary(result) }
}

export function verifyHoldout(before, after) {
  if (!isDeepStrictEqual(before.search, after.search))
    throw Error('Keep all search tasks and tests identical')
  const keys = (t) => [
    'id:' + t.id,
    'family:' + t.family,
    'source:' + sha(t.source),
    ...(t.origin?.repository ? ['repository:' + t.origin.repository] : []),
    ...(t.origin?.fix ? ['fix:' + t.origin.fix] : []),
  ]
  const known = new Set(before.tasks.flatMap(keys))
  for (const t of after.validation) {
    if (keys(t).some((k) => known.has(k)))
      throw Error('Previously seen validation task, family or repository: ' + t.id)
  }
}
// Only the frozen search prefix can cross into a new experiment. Regrade
// all its final files, including failures, before choosing a new policy.
async function reuseSearch(opt, manifest, suite) {
  const { audit } = await import('./proof.js')
  const source = readJson(join(opt.reuseSearch, 'report.json'))
  if (source.recording || !Array.isArray(source.rows))
    throw Error('Reuse requires a local search with saved edits')
  const settings = (m) => {
    const env = { ...m }
    if (opt.priorSuite) {
      delete env.suite
      delete env.validation
    } else delete env.partialCredit
    delete env.priorSuite
    delete env.reusedSearch
    return env
  }
  if (!isDeepStrictEqual(settings(source.manifest), settings(manifest)))
    throw Error('Source environment, task suite or budget settings changed')
  const stop = source.rows.findIndex((r) => r.split !== 'search')
  const rows = source.rows.slice(0, stop < 0 ? source.rows.length : stop)
  const original = verifyEvolution({ manifest: source.manifest, rows })
  if (!original.selected) throw Error('Source search is incomplete')
  const { changes } = await audit(original, opt.reuseSearch, opt.priorSuite ?? opt.suite)
  if (opt.priorSuite) verifyHoldout(await loadSuite(opt.priorSuite), suite)
  const hash = sha(JSON.stringify(rows))
  verifyEvolution({ manifest: { ...manifest, reusedSearch: hash }, rows })
  if (opt.keepEdits && changes.size) {
    const dest = join(opt.dir, 'edits')
    mkdirSync(dest, { recursive: true, mode: 0o700 })
    for (const [key, src] of changes)
      writeFileSync(join(dest, key + '.txt'), src, { flag: 'wx', mode: 0o600 })
  }
  return { hash, rows, priorSuite: opt.priorSuite ? source.manifest.suite : null }
}

export async function evolve(opt) {
  const { dir, host, signal, budget, progress = () => {} } = opt
  const suite = await loadSuite(opt.suite)
  const env = await environmentId(opt)
  const manifest = identity(env, suite, opt)
  const tasks = new Map(suite.tasks.map((t) => [t.id, t]))
  const controller = AbortSignal.timeout(budget)
  const stop = signal ? AbortSignal.any([signal, controller]) : controller
  mkdirSync(dir, { recursive: true })
  const lock = join(dir, 'run.lock')
  writeFileSync(lock, String(process.pid), { flag: 'wx' })
  try {
    const meta = join(dir, 'manifest.json'),
      ledger = join(dir, 'trials.jsonl'),
      freeze = join(dir, 'selection.json')
    if (opt.resume) {
      if (opt.reuseSearch) throw Error('Resume the new run without --reuse-search')
      const saved = readJson(meta)
      if (saved.reusedSearch) manifest.reusedSearch = saved.reusedSearch
      if (saved.priorSuite) manifest.priorSuite = saved.priorSuite
      if (!isDeepStrictEqual(manifest, saved)) throw Error('Environment, task pack or settings changed')
    } else {
      if ([meta, ledger, freeze, join(dir, 'report.json')].some(existsSync))
        throw Error('Run already exists. Use --resume or a new directory.')
      if (opt.reuseSearch) {
        const prefix = await reuseSearch(opt, manifest, suite)
        if (prefix.priorSuite) manifest.priorSuite = prefix.priorSuite
        manifest.reusedSearch = prefix.hash
        save(ledger, prefix.rows.map((r) => JSON.stringify(r)).join('\n') + '\n')
        progress(
          'Regraded ' +
            prefix.rows.length +
            ' prior search trials. All validation trials will run again.',
        )
      }
      save(meta, JSON.stringify(manifest, null, 2) + '\n')
    }
    const rows = readLedger(ledger)
    const p = replay(manifest, rows, (frozen) => {
      if (existsSync(freeze)) {
        if (!isDeepStrictEqual(frozen, readJson(freeze)))
          throw Error('Frozen policy differs from the search ledger')
      } else save(freeze, JSON.stringify(frozen, null, 2) + '\n')
      progress('Selected ' + describe(frozen.selected) + ' · starting validation')
    })
    const pin = async () => {
      if (!isDeepStrictEqual(await inventory(host, env.model.name), env.model))
        throw Error('Model identity changed')
    }
    try {
      if (!p.complete) await warmup(host, env.model.name, stop)
      while (p.next) {
        const { task, policy, generation, arm, round } = p.next
        stop.throwIfAborted()
        await pin()
        stop.throwIfAborted()
        progress(
          '[' +
            (rows.length + 1) +
            '] ' +
            (arm === 'search' ? 'search ' + generation : arm + ' ' + round) +
            ' · ' +
            task.id +
            ' · ' +
            describe(policy),
        )
        const { row, source } = await executeJob({
          ...opt,
          signal: stop,
          task: tasks.get(task.id),
          model: env.model.name,
          policy,
          round,
        })
        await pin()
        const record = { ...row, arm, generation }
        checkRow(p.next, record)
        if (opt.keepEdits && row.edited) {
          const files = join(dir, 'edits')
          mkdirSync(files, { recursive: true, mode: 0o700 })
          const file = join(files, row.sourceHash + '.txt')
          if (!existsSync(file)) writeFileSync(file, source, { mode: 0o600, flag: 'wx' })
        }
        appendFileSync(ledger, JSON.stringify(record) + '\n', { mode: 0o600, flush: true })
        rows.push(record)
        progress(
          '  ' +
            row.status +
            '   ' +
            (row.ms / 1000).toFixed(1) +
            's   ' +
            (row.tokens ?? '—') +
            ' tokens',
        )
        p.advance(record)
      }
    } catch (e) {
      if (!stop.aborted) throw e
    }
    const data = verifyEvolution({ manifest, rows })
    save(join(dir, 'report.json'), JSON.stringify(data, null, 2) + '\n')
    return data
  } finally {
    unlinkSync(lock)
  }
}
