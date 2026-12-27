import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { listen } from '../src/wire.js'
import { sendCompletion } from '../src/canary.js'
import { resolveBinary } from '../src/opencode.js'
import { executeJob } from '../src/engines.js'
const task = {
  id: 'test',
  family: 'test',
  issue: 'Fix addition.',
  split: 'search',
  source: 'export default (a,b)=>a-b',
  entry: 'default',
  path: 'lib/math.js',
  visible: [[[1, 2], 3]],
  hidden: [[[958347, 1], 958348]],
}
test(
  'real OpenCode replaces a range in a nested file without seeing the held-out test',
  { skip: !process.env.OPENCODE_BIN },
  async (t) => {
    const messages = []
    const server = createServer(async (req, res) => {
      let raw = ''
      for await (const chunk of req) raw += chunk
      messages.push(raw)
      const { model } = JSON.parse(raw)
      sendCompletion(
        res,
        model,
        messages.length === 1
          ? [['id1', 'checks_change', { first: 1, last: 1, replacement: 'export default (a,b)=>a+b' }]]
          : [],
        'Done',
      )
    })
    t.after(() => server.close())
    const { row } = await executeJob({
      agent: 'opencode',
      host: await listen(server),
      binary: resolveBinary(),
      steps: 4,
      timeout: 60000,
      model: 'local',
      task,
      round: 1,
      policy: { mode: 'range' },
    })
    assert.equal(row.status, 'pass', JSON.stringify(row))
    assert.match(messages[1], /public cases passed/)
    assert.ok(!messages.join('').includes('958347'))
  },
)
test('structured runner retries an ambiguous patch without seeing the hidden input', async (t) => {
  const seen = []
  const server = createServer(async (req, res) => {
    let raw = ''
    for await (const chunk of req) raw += chunk
    seen.push(raw)
    res.end(
      JSON.stringify({
        done: true,
        prompt_eval_count: 5,
        eval_count: 3,
        message: {
          content: JSON.stringify({ before: seen.length === 1 ? 'absent' : 'a-b', after: 'a+b' }),
        },
      }),
    )
  })
  t.after(() => server.close())
  const { row } = await executeJob({
    agent: 'ollama',
    host: await listen(server),
    steps: 3,
    timeout: 20000,
    model: 'local',
    task,
    round: 1,
    policy: { mode: 'exact' },
  })
  assert.equal(row.status, 'pass')
  assert.equal(row.tokens, 16)
  assert.match(seen[1], /did not match/)
  assert.ok(!seen.join('').includes('958347'))
})
