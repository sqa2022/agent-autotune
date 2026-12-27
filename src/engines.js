import { lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { bridge } from './wire.js'
import { isolatedConfig, environment, runClient } from './opencode.js'
import {
  brief,
  compile,
  instruction,
  policyFor,
  policyId,
  sizeOf,
  attempt,
  editFormat,
} from './policy.js'
import { edits, editSchema, numbered, patch, evaluatePublic } from './patch.js'
import { assessFile } from './judge.js'
import { sha } from './pack.js'
import { isText, readTextEdit, textRequest } from './text-edit.js'
import { fileName } from './history.js'

const server = fileURLToPath(new URL('./workspace-server.js', import.meta.url))
export function publicTask({ path, entry, visible, source, files = {}, issue }) {
  return { path: fileName(path), entry, visible, source, files, issue }
}

async function opencode({ task, host, binary, steps, model, policy, signal, debug }) {
  const root = mkdtempSync(join(tmpdir(), 'aa-'))
  const cwd = join(root, 'work')
  let proxy
  try {
    const { settings, request, mode } = compile(task, policy)
    const files = { ...task.files, [task.path]: task.source }
    for (const [name, contents] of Object.entries(files)) {
      const dest = join(cwd, fileName(name))
      mkdirSync(dirname(dest), { recursive: true })
      writeFileSync(dest, contents, { flag: 'wx' })
    }
    const promptPath = join(root, 'public.json')
    writeFileSync(promptPath, JSON.stringify({ task, mode }), { mode: 0o600 })
    proxy = await bridge({ host, model, signal, profile: settings })
    const config = isolatedConfig(model, proxy.url, settings, steps, cwd, {
      target: task.path,
      reads: Object.keys(files),
      server,
      managed: !!mode,
    })
    const env = { ...environment(root, config), AUTOTUNE_PUBLIC: promptPath }
    const client = await runClient(binary, cwd, env, request, signal, debug)
    const file = join(cwd, task.path)
    const stat = lstatSync(file, { throwIfNoEntry: false })
    const source =
      stat?.isFile() && stat.nlink === 1 && stat.size <= 65536 ? readFileSync(file, 'utf8') : ''
    const { turns, errors } = proxy.trace
    const active = turns.filter((t) => t.tools.length)
    const applied =
      active.length > 0 &&
      active.every(
        (t) => (!settings.prompt || t.promptApplied) && (!mode || t.tools.includes('checks_change')),
      )
    const status =
      client.code !== 0 || client.errors
        ? 'client-error'
        : errors.length
          ? 'provider-error'
          : !applied
            ? 'unobserved'
            : !turns.some((t) => t.calls.length)
              ? 'no-call'
              : !client.tools.length
                ? 'no-dispatch'
                : null
    return { source, status, tools: client.tools, turns }
  } finally {
    proxy?.close()
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
}

// Direct structured generations provide a second runner and a control without
// client dispatch. All strategies see the same issue, tests and source.
async function direct({ task, host, steps, model, policy, signal, round }) {
  const rule = policyFor(policy, task)
  const turns = [],
    tools = []
  let source = task.source,
    feedback = ''
  for (let step = 0; step < steps; step++) {
    const p = attempt(rule, step)
    const mode = editFormat(p)
    const text = isText(mode) ? textRequest(task, p) : null
    const format = text ? undefined : editSchema(mode)
    const problem =
      text?.problem ??
      brief(task) +
        '\n' +
        edits[mode].description +
        '\n' +
        instruction(p) +
        '\nOriginal source:\n' +
        (mode === 'range' ? numbered(task.source) : task.source)
    const start = performance.now()
    let reply
    try {
      const response = await fetch(host + '/api/chat', {
        signal,
        redirect: 'error',
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model,
          stream: false,
          format,
          messages: [
            {
              role: 'system',
              content:
                text?.system ??
                'Repair the module. Return JSON matching the requested schema. Preserve unrelated behavior.',
            },
            { role: 'user', content: problem + feedback },
          ],
          options: { num_predict: 1536, temperature: 0.2, seed: round * 1009 + step },
        }),
      })
      if (!response.ok) return { status: 'provider-error', turns, tools, source }
      reply = await response.json()
    } catch (error) {
      if (signal.aborted) return { source, turns, tools, status: 'timeout' }
      if (error instanceof TypeError || error instanceof SyntaxError)
        return { source, turns, tools, status: 'provider-error' }
      throw error
    }
    if (!reply.done || reply.error) return { status: 'provider-error', turns, tools, source }
    const tokens = reply.prompt_eval_count + reply.eval_count
    turns.push({
      format: mode,
      tools: ['checks_change'],
      calls: ['checks_change'],
      received: step ? ['checks_change'] : [],
      tokens: Number.isSafeInteger(tokens) && tokens > 0 ? tokens : null,
      requestMs: Math.round(performance.now() - start),
      finish: reply.done_reason === 'length' ? 'length' : 'stop',
    })
    let msg
    try {
      source = text
        ? readTextEdit(task.source, mode, reply.message.content)
        : patch(task.source, mode, JSON.parse(reply.message.content))
      tools.push({ tool: 'checks_change', ok: true })
      msg = await evaluatePublic(task, source)
      if (!task.visible.length || msg.startsWith('All ')) {
        turns.at(-1).outcome = 'public-pass'
        break
      }
      turns.at(-1).outcome = 'public-failure'
    } catch (e) {
      turns.at(-1).outcome = 'rejected'
      msg = e instanceof SyntaxError ? 'Invalid JSON. Use a shorter answer.' : e.message
      tools.push({ tool: 'checks_change', ok: false, cause: 'invalid-change' })
    }
    feedback =
      '\nPrevious attempt: ' +
      String(reply.message?.content).slice(0, 2500) +
      '\nFeedback: ' +
      msg.slice(0, 850) +
      '\nTry again starting from the original source.'
  }
  return { source, turns, tools }
}

export async function executeJob(job) {
  const { task, policy, agent, timeout, signal, round } = job
  const start = performance.now()
  const timer = AbortSignal.timeout(timeout)
  const abort = signal ? AbortSignal.any([signal, timer]) : timer
  if (!['opencode', 'ollama', 'auto'].includes(agent)) throw Error('Unknown runner')
  const native = agent === 'opencode' || (agent === 'auto' && policyFor(policy, task).mode === 'default')
  const run = native ? opencode : direct
  let output
  try {
    output = await run({ ...job, task: publicTask(task), signal: abort })
  } catch (e) {
    if (!timer.aborted) throw e
    output = { source: task.source, turns: [], tools: [] }
  }
  signal?.throwIfAborted()
  const { source, turns, tools } = output
  const elapsed = performance.now() - start
  const timed = timer.aborted || elapsed > timeout
  const edited = source !== task.source && !!source
  const visible = await assessFile(task, source, 'visible'),
    hidden = await assessFile(task, source, 'hidden')
  const failure = visible.failure ?? hidden.failure
  const status = timed
    ? 'timeout'
    : (output.status ?? (!edited ? 'no-edit' : failure ? 'failed-tests' : 'pass'))
  const tokens =
    turns.length && turns.every((t) => t.tokens > 0) ? turns.reduce((n, t) => n + t.tokens, 0) : null
  const ms = Math.round(performance.now() - start)
  return {
    source,
    row: {
      id: task.id,
      family: task.family,
      bytes: sizeOf(task),
      split: task.split,
      round,
      policy: policyId(policy),
      strategy: policyFor(policy, task).mode,
      sourceHash: sha(source),
      status,
      edited,
      ms,
      tokens,
      visible: visible.counts,
      hidden: hidden.counts,
      ...(failure && { failure }),
      tools,
      turns,
    },
  }
}
