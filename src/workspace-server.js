import { createInterface } from 'node:readline'
import { readFileSync, lstatSync, writeFileSync } from 'node:fs'
import { editSchema, edits, patch, evaluatePublic } from './patch.js'

// The parent process passes only public material in a file outside the trial directory.
// No arbitrary path or command is accepted over MCP.
const { task, mode } = JSON.parse(readFileSync(process.env.AUTOTUNE_PUBLIC, 'utf8'))
const tools = [
  {
    name: 'run',
    description: 'Test ' + task.path + ' against the public examples.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
]
if (mode)
  tools.unshift({ name: 'change', description: edits[mode].description, inputSchema: editSchema(mode) })
function response(id, result) {
  console.log(JSON.stringify({ jsonrpc: '2.0', id, result }))
}
const text = (text, isError = false) => ({ content: [{ type: 'text', text }], isError })
for await (const line of createInterface({ input: process.stdin })) {
  let r
  try {
    r = JSON.parse(line)
    const { id, method, params } = r
    if (id == null) continue
    if (method === 'initialize')
      response(id, {
        protocolVersion: params.protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: 'checks', version: '2.0.0' },
      })
    else if (method === 'tools/list') response(id, { tools })
    else if (method === 'ping') response(id, {})
    else if (method === 'tools/call' && tools.some((t) => t.name === params.name)) {
      const stat = lstatSync(task.path)
      if (!stat.isFile() || stat.nlink !== 1 || stat.size > 65536) throw Error()
      let source
      if (params.name === 'change') {
        try {
          source = patch(task.source, mode, params.arguments)
        } catch (e) {
          response(id, text(e.message, true))
          continue
        }
        writeFileSync(task.path, source)
      } else source = readFileSync(task.path, 'utf8')
      response(id, text(await evaluatePublic(task, source)))
    } else
      console.log(
        JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Unknown method' } }),
      )
  } catch {
    if (r?.id != null) response(r.id, text('Unable to check the current file', true))
  }
}
