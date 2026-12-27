import { createInterface } from 'node:readline'
import { readEvolution } from './proof.js'
import { suggest } from './repair.js'

const protocols = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']
const noArgs = { type: 'object', properties: {}, additionalProperties: false }
export function mcpSession(options) {
  const { data } = readEvolution(options.input)
  const active = Boolean(options.file && options.cases && data.summary.qualified && !data.recording)
  const tools = [
    {
      name: 'comparison',
      description: 'Read paired repair results and the deployment decision for the configured run.',
      inputSchema: noArgs,
      annotations: { readOnlyHint: true },
    },
  ]
  if (active)
    tools.push({
      name: 'propose_patch',
      description:
        'Run the selected local agent on the preconfigured file. Return a proposed diff only if the saved file passes all public and private tests. Does not write to the project.',
      inputSchema: noArgs,
      annotations: { readOnlyHint: true, openWorldHint: false },
    })
  const reply = (content, isError = false) => ({
    content: [{ type: 'text', text: JSON.stringify(content) }],
    isError,
  })
  let initialized = false
  return async function handle(request, signal) {
    if (!request || request.jsonrpc !== '2.0' || typeof request.method !== 'string')
      return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid request' } }
    const { id, method, params = {} } = request
    if (id == null) return null
    const result = (value) => ({ jsonrpc: '2.0', id, result: value })
    const error = (code, message) => ({ jsonrpc: '2.0', id, error: { code, message } })
    if (method === 'initialize') {
      initialized = true
      return result({
        protocolVersion: protocols.includes(params?.protocolVersion)
          ? params.protocolVersion
          : protocols[0],
        capabilities: { tools: {} },
        serverInfo: { name: 'agent-autotune', version: data.manifest.release },
      })
    }
    if (method === 'ping') return result({})
    if (!initialized) return error(-32002, 'Initialize first')
    if (method === 'tools/list') return result({ tools })
    if (method !== 'tools/call') return error(-32601, 'Unknown method')
    if (!tools.some((t) => t.name === params?.name) || Object.keys(params?.arguments ?? {}).length)
      return error(-32602, 'Unknown tool or unexpected arguments')
    if (params.name === 'comparison')
      return result(
        reply({ model: data.manifest.model.name, recording: !!data.recording, ...data.summary }),
      )
    try {
      const { row, patch } = await suggest({ ...options, signal })
      return result(
        reply({ status: row.status, visible: row.visible, hidden: row.hidden, patch }, !patch),
      )
    } catch {
      return result(
        reply('Local repair failed. Check model identity, paths and test cases with the CLI.', true),
      )
    }
  }
}
export async function serveMCP(options) {
  const handle = mcpSession(options)
  const requests = createInterface({ input: process.stdin })
  const output = (r) => process.stdout.write(JSON.stringify(r) + '\n')
  let busy
  const waiting = new Set()
  for await (const line of requests) {
    let r
    try {
      r = JSON.parse(line)
    } catch {
      output({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })
      continue
    }
    if (r?.method === 'notifications/cancelled' && busy && r.params?.requestId === busy.id) {
      busy.controller.abort()
      continue
    }
    const run = r?.method === 'tools/call' && r?.params?.name === 'propose_patch'
    if (run && busy) {
      output({
        jsonrpc: '2.0',
        id: r.id,
        error: { code: -32000, message: 'One repair is already running' },
      })
      continue
    }
    const controller = new AbortController()
    if (run) busy = { id: r.id, controller }
    const p = handle(r, controller.signal)
      .then((reply) => {
        if (reply && !controller.signal.aborted) output(reply)
      })
      .catch(() =>
        output({ jsonrpc: '2.0', id: r.id, error: { code: -32603, message: 'Request failed' } }),
      )
      .finally(() => {
        waiting.delete(p)
        if (run) busy = null
      })
    waiting.add(p)
  }
  await Promise.all(waiting)
}
