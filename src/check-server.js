import { createInterface } from 'node:readline'
import { readFileSync, lstatSync } from 'node:fs'
import { grade } from './pack.js'

// Local MCP server. Its single tool accepts no paths, commands or source arguments.
const { fn, visible } = JSON.parse(readFileSync('tests.json', 'utf8'))
const tool = {
  name: 'run',
  description: 'Run the public unit tests on source.js. No arguments.',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
}
for await (const line of createInterface({ input: process.stdin })) {
  let request
  try {
    request = JSON.parse(line)
    if (request.id == null) continue
    const { id, method, params } = request
    let result
    if (method === 'initialize') {
      result = {
        protocolVersion: params.protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: 'checks', version: '1.0.0' },
      }
    } else if (method === 'tools/list') result = { tools: [tool] }
    else if (method === 'tools/call' && params.name === 'run') {
      const stat = lstatSync('source.js')
      if (!stat.isFile() || stat.size > 32768) throw Error()
      const test = await grade(readFileSync('source.js', 'utf8'), fn, visible)
      result = { content: [{ type: 'text', text: test.error ?? `All ${test.total} tests passed.` }] }
    } else if (method === 'ping') result = {}
    else {
      console.log(
        JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Unknown method' } }),
      )
      continue
    }
    console.log(JSON.stringify({ jsonrpc: '2.0', id, result }))
  } catch {
    console.log(
      JSON.stringify({
        jsonrpc: '2.0',
        id: request?.id ?? null,
        error: { code: -32603, message: 'Test runner error' },
      }),
    )
  }
}
