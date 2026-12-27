import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  renameSync,
  unlinkSync,
} from 'node:fs'
import { join } from 'node:path'
import { arch, platform } from 'node:os'
import { randomUUID } from 'node:crypto'
import { loadPack, sha, smokeTask, transferHash } from './pack.js'
import { profile } from './profiles.js'
import { assess, select } from './scoring.js'
import { inventory } from './wire.js'
import { trial, version } from './opencode.js'

export const release = JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).version

export function save(path, content) {
  const temp = path + '.' + randomUUID()
  writeFileSync(temp, content, { flag: 'wx', mode: 0o600 })
  renameSync(temp, path)
}

export function schedule(tasks, names, rounds) {
  const plan = []
  for (let round = 1; round <= rounds; round++) {
    for (const [i, task] of tasks.entries()) {
      // Rotate the first condition so one profile does not always run cold.
      const offset = (i + round - 1) % names.length
      for (const name of [...names.slice(offset), ...names.slice(0, offset)])
        plan.push({ task, round, name })
    }
  }
  return plan
}

export async function warmup(host, model, signal) {
  const start = performance.now()
  const response = await fetch(host + '/api/generate', {
    method: 'POST',
    redirect: 'error',
    signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, prompt: 'Hello', stream: false, options: { num_predict: 1 } }),
  })
  if (!response.ok) throw Error(`Could not warm up model (HTTP ${response.status})`)
  const body = await response.json()
  if (!body.done || body.error) throw Error('Warm-up did not finish')
  return {
    ms: Math.round(performance.now() - start),
    tokens: (body.prompt_eval_count ?? 0) + (body.eval_count ?? 0),
  }
}

export function fingerprint(manifest) {
  const stable = { ...manifest }
  delete stable.created
  delete stable.warmups
  return sha(JSON.stringify(stable))
}

export function readLedger(file) {
  if (!existsSync(file)) return []
  const data = readFileSync(file, 'utf8')
  const lines = data.split('\n')
  const tail = lines.pop()
  if (tail) {
    // A killed append can leave one incomplete record. Never skip a bad inner row.
    try {
      JSON.parse(tail)
      lines.push(tail)
    } catch {
      /* partial write */
    }
    save(file, lines.length ? lines.join('\n') + '\n' : '')
  }
  return lines.map((line) => JSON.parse(line))
}

export async function experiment(options) {
  const {
    host,
    model,
    binary,
    dir,
    candidates,
    steps,
    repeats,
    timeout,
    budget,
    resume,
    mode,
    signal,
    progress = () => {},
    execute = trial,
  } = options
  const check = mode === 'check'
  const installation = await inventory(host, model)
  const client = (options.readVersion ?? version)(binary)
  const pack =
    check && !options.task ? { tasks: [smokeTask()], hash: 'build-id-v1' } : await loadPack(options.pack)
  if (check && options.task) {
    const single = pack.tasks.find((t) => t.id === options.task)
    if (!single) throw Error('No such task in this pack: ' + options.task)
    pack.tasks = [{ ...single, split: 'check' }]
  }
  const search = pack.tasks.filter((t) => t.split !== 'validation')
  const validation = pack.tasks.filter((t) => t.split === 'validation')
  const target = options.checkProfile ?? 'default'
  const names = check ? [...new Set(['default', target])] : ['default', ...candidates]
  const searchPlan = schedule(search, check ? [target] : names, 1)
  const total = searchPlan.length + validation.length * 2 * repeats
  let manifest = {
    schema: 1,
    release,
    mode,
    created: new Date().toISOString(),
    platform: platform() + '-' + arch(),
    node: process.version,
    opencode: client,
    model: installation,
    pack: pack.hash,
    profiles: Object.fromEntries(names.map((n) => [n, profile(n, options.noThinking)])),
    ...(options.noThinking && { noThinking: true }),
    ...(options.pack && pack.hash !== transferHash && { customPack: true }),
    validationCount: validation.length,
    repeats,
    steps,
    timeout,
    context: 16384,
    output: 1536,
    planned: total,
    warmups: [],
  }
  mkdirSync(dir, { recursive: true })
  const lock = join(dir, 'run.lock')
  try {
    writeFileSync(lock, String(process.pid), { flag: 'wx' })
  } catch {
    throw Error('Run directory is locked. Check run.lock before resuming.')
  }
  try {
    const meta = join(dir, 'manifest.json')
    const log = join(dir, 'trials.jsonl')
    if (resume) {
      if (!existsSync(meta)) throw Error('No manifest in --out. Use the original run directory.')
      const original = JSON.parse(readFileSync(meta))
      if (fingerprint(original) !== fingerprint(manifest))
        throw Error('Model, runtime, tasks or settings changed. Use a new directory.')
      manifest = original
    } else if (existsSync(meta) || existsSync(log) || existsSync(join(dir, 'report.json'))) {
      throw Error('Output already exists. Use --resume or a different --out directory.')
    }
    const persist = () => save(meta, JSON.stringify(manifest, null, 2) + '\n')
    persist()
    const rows = readLedger(log)
    if (rows.length > total) throw Error('Ledger is longer than the planned run')
    const deadline = AbortSignal.timeout(budget)
    const stop = AbortSignal.any([deadline, ...(signal ? [signal] : [])])
    let candidate = null
    let cursor = 0
    const verifyModel = async () => {
      const current = await inventory(host, installation.name)
      if (current.digest !== installation.digest || current.server !== installation.server) {
        throw Error('Ollama server or model changed during the run. Discard this directory.')
      }
    }
    const play = async (plan) => {
      for (const job of plan) {
        const old = rows[cursor++]
        if (old) {
          if (
            old.id !== job.task.id ||
            old.profile !== job.name ||
            old.round !== job.round ||
            old.split !== job.task.split
          )
            throw Error('Ledger does not match the run plan')
          continue
        }
        stop.throwIfAborted()
        await verifyModel()
        progress({ index: cursor, total, job })
        const row = await execute({
          ...job,
          binary,
          host,
          model: installation.name,
          timeout,
          steps,
          noThinking: options.noThinking,
          signal: stop,
        })
        await verifyModel()
        appendFileSync(log, JSON.stringify(row) + '\n', { mode: 0o600, flush: true })
        rows.push(row)
        progress({ index: cursor, total, row })
      }
    }
    try {
      if (rows.length < total) {
        progress({ warmup: installation.name })
        manifest.warmups.push(await warmup(host, installation.name, stop))
        persist()
      }
      await play(searchPlan)
      if (!check) {
        candidate = select(rows, candidates)
        if (
          !options.full &&
          rows.length === searchPlan.length &&
          rows.every((row) => row.status === 'timeout')
        ) {
          const summary = assess(manifest, rows, candidate, false)
          return { manifest, rows, summary, stopReason: 'search-timeouts' }
        }
        progress({ candidate })
        await play(schedule(validation, ['default', candidate], repeats))
      }
    } catch (error) {
      if (!stop.aborted) throw error
    }
    if (!candidate && !check && rows.length >= searchPlan.length) candidate = select(rows, candidates)
    const summary = assess(manifest, rows, candidate, rows.length === total)
    return { manifest, rows, summary }
  } finally {
    unlinkSync(lock)
  }
}
