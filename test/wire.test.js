import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { Stream, bridge, localHost, listen, inventory } from '../src/wire.js'
import { sendCompletion } from '../src/canary.js'
import { direct } from '../src/probe.js'

function encode(calls) {
  let result = ''
  sendCompletion(
    {
      writeHead() {},
      write(x) {
        result += x
      },
      end(x) {
        result += x
      },
    },
    'fixture',
    calls,
  )
  return Buffer.from(result.replaceAll('\n', '\r\n'))
}

test('rebuild parallel calls split at every byte including a UTF-8 boundary', () => {
  const raw = encode([
    ['one', 'read', { label: 'café' }],
    ['two', 'read', { label: '2' }],
  ])
  const stream = new Stream()
  for (const byte of raw) stream.push(Uint8Array.of(byte))
  stream.end()
  assert.equal(stream.done, true)
  assert.equal(stream.complete(), true)
  assert.equal(stream.usage, 230)
  assert.equal(JSON.parse(stream.calls.get(0).function.arguments).label, 'café')
  assert.equal(stream.calls.get(1).id, 'two')
})
test('distinguish malformed JSON, repeated ids and truncated arguments', () => {
  const stream = new Stream()
  stream.push(
    encode([
      ['id', 'read', {}],
      ['id', 'read', {}],
    ]),
  )
  assert.equal(stream.end().complete(), false)
  stream.line('data: {')
  assert.equal(stream.malformed, 1)
  const partial = new Stream()
  partial.event({
    choices: [{ delta: { tool_calls: [{ id: 'x', function: { name: 'lookup', arguments: '{' } }] } }],
  })
  assert.equal(partial.complete(), false)
})
test('accept loopback only, reject credentials and paths', () => {
  assert.equal(localHost('localhost:11434'), 'http://localhost:11434')
  assert.equal(localHost('http://[::1]:8888/'), 'http://[::1]:8888')
  for (const url of [
    'http://example.com',
    'http://localhost:8000/v1',
    'http://a:b@127.0.0.1',
    'file:///tmp/x',
  ]) {
    assert.throws(() => localHost(url))
  }
})
async function server(t, handler) {
  const app = createServer(handler)
  t.after(() => {
    app.close()
    app.closeAllConnections()
  })
  return listen(app)
}
test('doctor excludes remote models, and resolves a local latest alias', async (t) => {
  const host = await server(t, (req, res) => {
    const models = [
      { name: 'local:latest', digest: 'abc' },
      { name: 'model:cloud', digest: 'xyz' },
      { name: 'hidden', remote_host: 'remote', digest: '123' },
    ]
    res.end(JSON.stringify(req.url === '/api/tags' ? { models } : { version: '0.1' }))
  })
  assert.equal((await inventory(host)).models.length, 1)
  assert.equal((await inventory(host, 'local')).digest, 'abc')
  await assert.rejects(inventory(host, 'hidden'), /not found/)
})
for (const mode of ['pass', 'partial-batch', 'wrong-result', 'plain-text']) {
  test(`probe reports ${mode}`, async (t) => {
    const host = await server(t, async (req, res) => {
      let raw = ''
      for await (const chunk of req) raw += chunk
      const { model, messages } = JSON.parse(raw)
      const values = messages.filter((m) => m.role === 'tool').map((m) => JSON.parse(m.content))
      if (values.length) {
        const args = Object.fromEntries(values.map((v) => [v.slot, v.value]))
        if (mode === 'wrong-result') args.left = 'wrong'
        return sendCompletion(res, model, [['c', 'submit', args]])
      }
      const calls = [
        ['a', 'lookup', { slot: 'left' }],
        ['b', 'lookup', { slot: 'right' }],
      ]
      sendCompletion(
        res,
        model,
        mode === 'plain-text' ? [] : calls.slice(0, mode === 'partial-batch' ? 1 : 2),
        'lookup()',
      )
    })
    const result = await direct({ model: 'fixture', host })
    assert.equal(result.status, mode)
    assert.equal(result.consumed, mode === 'pass')
  })
}
test('bridge pins the model, forwards the payload, strips headers and retains no content', async (t) => {
  let payload, authorization
  const host = await server(t, async (req, res) => {
    let raw = ''
    for await (const chunk of req) raw += chunk
    payload = JSON.parse(raw)
    authorization = req.headers.authorization
    sendCompletion(res, 'fixture', [['test', 'read', { filePath: 'private-payload' }]])
  })
  const proxy = await bridge({
    host,
    model: 'fixture',
    signal: new AbortController().signal,
    profile: { prompt: 'focused' },
  })
  t.after(proxy.close)
  const request = {
    model: 'fixture',
    stream: true,
    messages: [{ role: 'system', content: 'focused private-payload' }],
    tools: [{ function: { name: 'read' } }],
  }
  const post = (model) =>
    fetch(proxy.url + '/chat/completions', {
      method: 'POST',
      headers: { authorization: 'secret' },
      body: JSON.stringify({ ...request, model }),
    })
  assert.equal((await post('other')).status, 400)
  const response = await post('fixture')
  assert.ok((await response.text()).includes('[DONE]'))
  assert.deepEqual(payload, request)
  assert.equal(authorization, undefined)
  assert.equal(proxy.trace.turns[0].promptApplied, true)
  assert.deepEqual(proxy.trace.turns[0].calls, ['read'])
  assert.ok(!JSON.stringify(proxy.trace).includes('private-payload'))
})
test('metadata reads reconnect after transport loss and never ignore a model or HTTP error', async (t) => {
  let versions = 0,
    tags = 0
  const app = createServer((req, res) => {
    if (req.url === '/api/version') {
      versions++
      if (versions === 1) return req.socket.destroy()
      return res.end('{"version":"test"}')
    }
    tags++
    if (tags === 1) return res.end('{"models":[{"name":"local","digest":"new"}]}')
    res.writeHead(404)
    res.end()
  })
  t.after(() => app.close())
  const host = await listen(app)
  assert.equal((await inventory(host, 'local')).digest, 'new')
  assert.equal(versions, 2)
  assert.equal(tags, 1)
  await assert.rejects(inventory(host, 'local'), /HTTP 404/)
  assert.equal(tags, 2)
})
