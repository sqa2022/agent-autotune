import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'

export function localHost(value = 'http://127.0.0.1:11434') {
  const url = new URL(value.includes('://') ? value : 'http://' + value)
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    !['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname) ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  ) {
    throw Error('Use a loopback Ollama host, e.g. http://127.0.0.1:11434')
  }
  return url.origin
}

export async function inventory(host, model) {
  const get = async (path) => {
    // An aborted generation can close a pooled connection just as we check
    // the model digest. Only retry these read-only metadata requests.
    for (let attempt = 0; ; attempt++) {
      let response
      try {
        response = await fetch(host + path, { redirect: 'error', signal: AbortSignal.timeout(5000) })
      } catch {
        if (attempt >= 2)
          throw Error(`Cannot reach Ollama at ${host}. Start ollama serve or set --host.`)
        await delay(150 * (attempt + 1))
        continue
      }
      if (!response.ok) throw Error(`Ollama ${path} returned HTTP ${response.status}`)
      return response.json()
    }
  }
  const [server, tags] = await Promise.all([get('/api/version'), get('/api/tags')])
  const models = tags.models
    .filter((m) => m.digest && !m.remote_model && !m.remote_host && !/[:-]cloud$/.test(m.name))
    .map((m) => ({ name: m.name, digest: m.digest, quant: m.details?.quantization_level ?? 'unknown' }))
  if (!model) return { server: server.version, models }
  const match = models.find((m) => m.name === model || m.name === model + ':latest')
  if (!match || !/^[\w.-]+(?:\/[\w.-]+)*(?::[\w.-]+)?$/.test(match.name)) {
    throw Error(`Local model "${model}" not found. Run agent-autotune doctor to list installed models.`)
  }
  return { server: server.version, ...match }
}

// Tool arguments may span many events. Parallel calls are indexed independently.
// The decoder never retains an assistant's prose or chain of thought.
export class Stream {
  #decoder = new TextDecoder()
  #buffer = ''
  calls = new Map()
  text = false
  malformed = 0
  usage = null
  finish = null
  done = false
  push(bytes) {
    this.#buffer += this.#decoder.decode(bytes, { stream: true })
    const lines = this.#buffer.split('\n')
    this.#buffer = lines.pop()
    if (this.#buffer.length > 1_000_000) throw Error('Oversized stream event')
    for (const line of lines) this.line(line.trim())
  }
  end() {
    this.line((this.#buffer + this.#decoder.decode()).trim())
    this.#buffer = ''
    return this
  }
  line(line) {
    if (!line.startsWith('data:')) return
    const data = line.slice(5).trim()
    if (data === '[DONE]') {
      this.done = true
      return
    }
    try {
      this.event(JSON.parse(data))
    } catch {
      this.malformed++
    }
  }
  event(packet) {
    if (packet.error) this.malformed++
    const usage = packet.usage
    if (Number.isSafeInteger(usage?.total_tokens) && usage.total_tokens > 0)
      this.usage = usage.total_tokens
    const choice = packet.choices?.[0]
    if (!choice) return
    const delta = choice.delta ?? choice.message ?? {}
    this.finish = choice.finish_reason ?? this.finish
    if (delta.content) this.text = true
    for (const [i, part] of (delta.tool_calls ?? []).entries()) {
      const index = part.index ?? i
      const call = this.calls.get(index) ?? {
        id: '',
        type: 'function',
        function: { name: '', arguments: '' },
      }
      if (part.id && call.id && call.id !== part.id) this.malformed++
      call.id ||= part.id
      if (part.function?.name) call.function.name += part.function.name
      call.function.arguments += part.function?.arguments ?? ''
      this.calls.set(index, call)
    }
  }
  complete() {
    const ids = new Set()
    return [...this.calls.values()].every((c) => {
      if (!c.id || ids.has(c.id) || !c.function.name) return false
      ids.add(c.id)
      try {
        const args = JSON.parse(c.function.arguments)
        return args && typeof args === 'object' && !Array.isArray(args)
      } catch {
        return false
      }
    })
  }
}

export async function listen(server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return 'http://127.0.0.1:' + server.address().port
}

const known = new Set(['read', 'write', 'edit', 'checks_run', 'checks_change', 'apply_patch', 'invalid'])
export const safeTool = (s) => (known.has(s) ? s : 'other')

// One reverse proxy per trial. Route only the pinned model and never forward
// OpenCode's headers. The returned observations are safe to write to a report.
export async function bridge({ host, model, signal, profile, token, onRequest }) {
  const prefix = '/' + randomBytes(16).toString('hex')
  const turns = []
  const pending = new Map()
  const trace = { turns, errors: [], summaries: 0, tokenReturned: false }
  const server = createServer(async (req, res) => {
    const requestSignal = new AbortController()
    res.on('close', () => requestSignal.abort())
    try {
      if (req.method !== 'POST' || req.url !== prefix + '/v1/chat/completions') {
        res.writeHead(404).end()
        return
      }
      let raw = ''
      req.setEncoding('utf8')
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > 2_000_000) throw Error('request-size')
      }
      const body = JSON.parse(raw)
      if (body.model !== model || !Array.isArray(body.messages)) {
        res.writeHead(400).end()
        trace.errors.push('wrong-model')
        return
      }
      onRequest?.(body)
      const system = body.messages
        .filter((m) => m.role === 'system')
        .map((m) => m.content)
        .join('\n')
      const tools = body.tools?.map((t) => safeTool(t.function?.name)) ?? []
      const received = []
      for (const m of body.messages) {
        if (m.role !== 'tool' || !pending.has(m.tool_call_id)) continue
        received.push(pending.get(m.tool_call_id))
        pending.delete(m.tool_call_id)
        if (token && JSON.stringify(m.content).includes(token)) trace.tokenReturned = true
      }
      const turn = {
        tools,
        received,
        calls: [],
        tokens: null,
        finish: null,
        temperature: body.temperature ?? null,
        promptApplied: profile.prompt ? system.includes(profile.prompt) : null,
        ...(profile.reasoningEffort && { effort: body.reasoning_effort === 'none' ? 'none' : null }),
      }
      const sent = performance.now()
      turns.push(turn)
      const upstream = await fetch(host + '/v1/chat/completions', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        redirect: 'error',
        body: raw,
        signal: AbortSignal.any([signal, requestSignal.signal]),
      })
      turn.headersMs = Math.round(performance.now() - sent)
      if (!upstream.ok) trace.errors.push('http-' + upstream.status)
      res.writeHead(upstream.status, {
        'content-type': upstream.headers.get('content-type') ?? 'text/event-stream',
      })
      const stream = new Stream()
      let json = ''
      for await (const chunk of upstream.body) {
        if (body.stream) stream.push(chunk)
        else json += Buffer.from(chunk).toString('utf8')
        res.write(chunk)
      }
      if (!body.stream && upstream.ok) stream.event(JSON.parse(json))
      stream.end()
      turn.requestMs = Math.round(performance.now() - sent)
      for (const call of stream.calls.values()) {
        const name = safeTool(call.function.name)
        turn.calls.push(name)
        if (call.id) pending.set(call.id, name)
      }
      turn.tokens = stream.usage
      turn.finish = ['stop', 'length', 'tool_calls', 'content_filter'].includes(stream.finish)
        ? stream.finish
        : null
      turn.text = stream.text
      if (!stream.complete() || stream.malformed || (body.stream && !stream.done && !stream.finish))
        trace.errors.push('incomplete-stream')
      res.end()
    } catch {
      if (!signal.aborted) trace.errors.push('provider-connection')
      if (!res.headersSent) res.writeHead(502)
      res.end()
    }
  })
  return {
    url: (await listen(server)) + prefix + '/v1',
    trace,
    close() {
      server.close()
      server.closeAllConnections()
    },
  }
}
