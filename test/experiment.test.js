import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { listen } from '../src/wire.js'
import { experiment } from '../src/experiment.js'
import { emit } from '../src/report.js'
import { readRecord } from '../src/records.js'
import { diagnosis } from '../src/diagnosis.js'

async function rig(t) {
  const model = { name: 'local:fixture', digest: '0'.repeat(64) }
  const dir = mkdtempSync(join(tmpdir(), 'run-test-'))
  const app = createServer((req, res) => {
    req.resume()
    const data =
      req.url === '/api/tags'
        ? { models: [model] }
        : req.url === '/api/version'
          ? { version: 'test' }
          : { done: true, eval_count: 1 }
    res.end(JSON.stringify(data))
  })
  t.after(() => {
    app.close()
    app.closeAllConnections()
    rmSync(dir, { recursive: true, force: true })
  })
  const host = await listen(app)
  const calls = []
  const config = {
    dir,
    host,
    model: model.name,
    readVersion: () => '1.19.6',
    candidates: ['serial', 'direct'],
    mode: 'tune',
    steps: 5,
    repeats: 2,
    timeout: 1000,
    budget: 20000,
    execute: async ({ task, name, round }) => {
      calls.push(task.id + '-' + name + '-' + round)
      const pass = name === 'direct'
      return {
        id: task.id,
        family: task.family,
        split: task.split,
        round,
        profile: name,
        status: pass ? 'pass' : 'no-edit',
        ms: 30,
        tokens: 42,
        applied: true,
        edited: pass,
        client: { tools: [{ tool: 'read', ok: true }] },
        turns: [],
        errors: [],
        checked: pass,
        visible: [Number(pass), 1],
        hidden: [Number(pass), 1],
      }
    },
  }
  return { config, calls, model }
}
test('interruption, partial report, resume, selection and report regeneration', async (t) => {
  const { config, calls } = await rig(t)
  const abort = new AbortController()
  const partial = await experiment({
    ...config,
    signal: abort.signal,
    progress(e) {
      if (e.row && e.index === 7) abort.abort()
    },
  })
  assert.equal(partial.summary.complete, false)
  assert.equal(partial.summary.recommend, false)
  assert.equal(calls.length, 7)
  emit(partial, config.dir)
  assert.equal(existsSync(join(config.dir, 'candidate.json')), false)
  await assert.rejects(experiment(config), /already exists/)
  await assert.rejects(experiment({ ...config, steps: 6, resume: true }), /changed/)
  const full = await experiment({ ...config, resume: true })
  assert.equal(calls.length, 30)
  assert.equal(new Set(calls).size, 30)
  assert.equal(full.summary.candidate, 'direct')
  assert.equal(full.summary.recommend, true)
  assert.equal(full.summary.wins, 12)
  emit(full, config.dir)
  assert.deepEqual(readRecord(join(config.dir, 'report.json')).summary, full.summary)
  assert.deepEqual(JSON.parse(readFileSync(join(config.dir, 'candidate.json'))), {
    agent: { build: { reasoningEffort: 'none' } },
  })
  assert.equal(existsSync(join(config.dir, 'run.lock')), false)
  const replay = await experiment({ ...config, resume: true })
  assert.deepEqual(replay, full)
  assert.equal(calls.length, 30)
})
test('digest drift aborts before a row gets committed', async (t) => {
  const { config, model } = await rig(t)
  await assert.rejects(
    experiment({
      ...config,
      progress(e) {
        if (e.job) model.digest = '1'.repeat(64)
      },
    }),
    /changed/,
  )
  assert.equal(existsSync(join(config.dir, 'trials.jsonl')), false)
  assert.equal(existsSync(join(config.dir, 'run.lock')), false)
})
test('check mode does one task and never exports a tuning profile', async (t) => {
  const { config } = await rig(t)
  const record = await experiment({ ...config, mode: 'check', candidates: [] })
  emit(record, config.dir)
  assert.equal(record.rows.length, 1)
  assert.equal(record.summary.recommend, false)
  assert.match(readFileSync(join(config.dir, 'report.html'), 'utf8'), /Check failed/)
})
test('a fixed reasoning setting is recorded for both arms and reproduced', async (t) => {
  const { config } = await rig(t)
  const run = await experiment({ ...config, noThinking: true, candidates: ['rewrite'] })
  emit(run, config.dir)
  const saved = readRecord(join(config.dir, 'report.json'))
  assert.equal(saved.manifest.profiles.default.reasoningEffort, 'none')
  assert.equal(saved.manifest.profiles.rewrite.reasoningEffort, 'none')
  assert.match(readFileSync(join(config.dir, 'repro.md'), 'utf8'), /--no-thinking/)
  await assert.rejects(experiment({ ...config, resume: true, candidates: ['rewrite'] }), /changed/)
})

test('stop after all search attempts time out, unless explicitly resumed in full', async (t) => {
  const { config, calls } = await rig(t)
  const perform = config.execute
  config.execute = async (args) => ({ ...(await perform(args)), status: 'timeout' })
  const record = await experiment(config)
  assert.equal(record.stopReason, 'search-timeouts')
  assert.equal(calls.length, 6)
  assert.equal(record.summary.recommend, false)
  emit(record, config.dir)
  const full = await experiment({ ...config, resume: true, full: true })
  assert.equal(calls.length, 30)
  assert.equal(full.summary.complete, true)
  assert.equal(full.summary.recommend, false)
})

test('single-task reproduction uses exactly the requested profile', async (t) => {
  const { config, calls } = await rig(t)
  const record = await experiment({
    ...config,
    mode: 'check',
    task: 'zero-retries',
    checkProfile: 'direct',
  })
  emit(record, config.dir)
  assert.deepEqual(calls, ['zero-retries-direct-1'])
  assert.equal(record.summary.recommend, false)
  await assert.rejects(experiment({ ...config, mode: 'check', task: 'missing' }), /No such task/)
})

test('a denied read counts once per validation trial even after retries', () => {
  const denied = { tool: 'read', ok: false, cause: 'permission' }
  const sample = {
    split: 'validation',
    status: 'no-edit',
    applied: true,
    edited: false,
    turns: [{ calls: ['read'] }],
    client: { tools: [denied, denied] },
  }
  const result = diagnosis([sample, { ...sample, split: 'search' }])
  assert.ok(result.items.some(([n, , id]) => n === 1 && id === 'read-denied'))
  assert.match(result.hint, /source.js/)
})
test('late verified edits remain timeouts', () => {
  const sample = {
    split: 'validation',
    status: 'timeout',
    applied: true,
    edited: true,
    hidden: [1, 1],
    visible: [1, 1],
    turns: [{ calls: ['read', 'edit'] }],
    client: { tools: [] },
  }
  const result = diagnosis([sample, { ...sample, split: 'search' }])
  assert.equal(result.n, 1)
  assert.ok(result.items.some(([n, , id]) => n === 1 && id === 'timeout-pass'))
  assert.match(result.hint, /deadline/)
})
