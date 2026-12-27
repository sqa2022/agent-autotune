import { randomBytes } from 'node:crypto'
import { Stream } from './wire.js'

const tool = (name, description, properties) => ({
  type: 'function',
  function: {
    name,
    description,
    parameters: {
      type: 'object',
      properties,
      required: Object.keys(properties),
      additionalProperties: false,
    },
  },
})
const string = { type: 'string' }

export async function direct({ host, model, count = 2, signal, timeout = 30000 }) {
  const stop = AbortSignal.any([AbortSignal.timeout(timeout), ...(signal ? [signal] : [])])
  const slots = ['left', 'right'].slice(0, count)
  const messages = [
    {
      role: 'user',
      content: `Call lookup once for each of these slots in a single response: ${slots.join(', ')}. Then call submit with the exact returned values. Use function calls only.`,
    },
  ]
  const trace = { requested: count, streams: [], status: 'missing-call', consumed: false }
  async function request(tools) {
    const response = await fetch(host + '/v1/chat/completions', {
      method: 'POST',
      redirect: 'error',
      signal: stop,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model,
        messages,
        tools,
        stream: true,
        temperature: 0,
        max_tokens: 1024,
        stream_options: { include_usage: true },
      }),
    })
    if (!response.ok) throw Error(`HTTP ${response.status} from chat completions`)
    const stream = new Stream()
    for await (const bytes of response.body) stream.push(bytes)
    stream.end()
    const complete = !!(stream.done || stream.finish) && !stream.malformed && stream.complete()
    trace.streams.push({ calls: stream.calls.size, text: stream.text, complete, tokens: stream.usage })
    if (!complete) {
      trace.status = 'invalid-stream'
      return []
    }
    if (!stream.calls.size) trace.status = stream.text ? 'plain-text' : 'missing-call'
    return [...stream.calls.values()]
  }
  const calls = await request([
    tool('lookup', 'Get the current value for a slot.', { slot: { ...string, enum: slots } }),
  ])
  if (!calls.length) return trace
  const values = {}
  messages.push({ role: 'assistant', content: '', tool_calls: calls })
  for (const call of calls) {
    const { slot } = JSON.parse(call.function.arguments)
    if (call.function.name !== 'lookup' || !slots.includes(slot) || Object.hasOwn(values, slot)) {
      return { ...trace, status: 'unexpected-call' }
    }
    values[slot] = randomBytes(5).toString('hex')
    messages.push({
      role: 'tool',
      name: 'lookup',
      tool_call_id: call.id,
      content: JSON.stringify({ slot, value: values[slot] }),
    })
  }
  if (calls.length !== count) return { ...trace, status: 'partial-batch' }
  const follow = await request([
    tool('submit', 'Submit the returned values.', Object.fromEntries(slots.map((k) => [k, string]))),
  ])
  if (!follow.length) return trace
  const args = JSON.parse(follow[0].function.arguments)
  trace.consumed =
    follow.length === 1 &&
    follow[0].function.name === 'submit' &&
    slots.every((s) => args[s] === values[s])
  trace.status = trace.consumed ? 'pass' : 'wrong-result'
  return trace
}
