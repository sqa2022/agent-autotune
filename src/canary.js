import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { listen } from './wire.js'
import { smokeTask } from './pack.js'
import { trial } from './opencode.js'

const nonce = () => randomBytes(5).toString('hex')

// Send arguments in two pieces, interleaved by tool index. A client which
// concatenates all argument deltas into one buffer will lose the second call.
export function sendCompletion(res, model, calls, text, pressure) {
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  const input = pressure ? 15800 : 200
  const id = 'chatcmpl-' + nonce()
  function send(delta, finish = null) {
    const chunk = {
      id,
      object: 'chat.completion.chunk',
      created: 1,
      model,
      choices: [{ index: 0, delta, finish_reason: finish }],
      ...(finish && {
        usage: { prompt_tokens: input, completion_tokens: 30, total_tokens: input + 30 },
      }),
    }
    res.write('data: ' + JSON.stringify(chunk) + '\n\n')
  }
  if (calls.length) {
    for (const first of [true, false]) {
      const fragments = calls.map(([id, name, args], index) => {
        const json = JSON.stringify(args)
        const cut = Math.max(1, Math.floor(json.length / 2))
        return first
          ? { index, id, type: 'function', function: { name, arguments: json.slice(0, cut) } }
          : { index, function: { arguments: json.slice(cut) } }
      })
      send({ ...(first && { role: 'assistant' }), tool_calls: fragments })
    }
  } else send({ role: 'assistant', content: text })
  send({}, calls.length ? 'tool_calls' : 'stop')
  res.end('data: [DONE]\n\n')
}

export async function canary({ binary, kind, timeout = 30000, signal, debug, onRequest }) {
  const task = smokeTask()
  const parallel = kind === 'parallel'
  const compact = kind === 'compaction'
  const second = nonce()
  const marker = 'resume-' + nonce()
  if (parallel) task.visible[0][0].push(second)
  const evidence = {
    read: false,
    ...(parallel && { bothIds: false }),
    ...(compact && { summary: false, resumed: false }),
  }
  let stage = 'read'
  const server = createServer(async (req, res) => {
    let raw = ''
    for await (const chunk of req) raw += chunk
    const { model, messages, tools } = JSON.parse(raw)
    const serialized = JSON.stringify(messages)
    const result = (id) =>
      JSON.stringify(messages.find((m) => m.role === 'tool' && m.tool_call_id === id)?.content ?? '')
    const reply = (calls = [], text = 'Done.', pressure = false) =>
      sendCompletion(res, model, calls, text, pressure)
    if (!tools?.length) {
      if (compact && serialized.includes(task.token)) {
        evidence.summary = true
        return reply(
          [],
          `${marker}. Read source.js. Replace "stale" with "${task.token}", then run the tests.`,
        )
      }
      return reply()
    }
    if (stage === 'read') {
      stage = 'edit'
      const calls = [['call_read', 'read', { filePath: 'source.js' }]]
      if (parallel) calls.push(['call_tests', 'read', { filePath: 'tests.json' }])
      return reply(calls, undefined, compact)
    }
    if (stage === 'edit') {
      if (compact) evidence.resumed = evidence.summary && serialized.includes(marker)
      evidence.read =
        result('call_read').includes('Current build ID: ' + task.token) ||
        (compact && evidence.resumed && serialized.includes(task.token))
      if (parallel) evidence.bothIds = evidence.read && result('call_tests').includes(second)
      if (!evidence.read || (parallel && !evidence.bothIds)) return reply()
      stage = 'test'
      return reply([
        [
          'call_edit',
          'edit',
          { filePath: 'source.js', oldString: '"stale"', newString: JSON.stringify(task.token) },
        ],
      ])
    }
    if (stage === 'test') {
      stage = 'done'
      return reply([['call_check', 'checks_run', {}]])
    }
    return reply()
  })
  try {
    const host = await listen(server)
    const row = await trial({
      host,
      model: 'canary',
      binary,
      task,
      name: 'concise',
      round: 1,
      timeout,
      steps: 7,
      signal,
      compact,
      debug,
      onRequest,
    })
    const ok =
      row.edited &&
      row.checked &&
      row.read &&
      row.visible[0] &&
      row.hidden[0] &&
      Object.values(evidence).every(Boolean) &&
      (row.status === 'pass' || (compact && row.status === 'missing-result'))
    return {
      kind,
      status: ok ? 'pass' : row.status === 'pass' ? 'unobserved' : row.status,
      ms: row.ms,
      evidence,
      tools: row.client.tools,
      verified: row.edited && row.hidden[0] === row.hidden[1],
    }
  } finally {
    server.close()
    server.closeAllConnections()
  }
}
