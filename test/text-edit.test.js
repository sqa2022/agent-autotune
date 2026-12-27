import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readTextEdit, textProposals } from '../src/text-edit.js'
import { plan, identity } from '../src/evolution.js'
import { executeJob } from '../src/engines.js'
import { listen } from '../src/wire.js'
import { parse } from '../src/cli.js'
import { loadSuite } from '../src/history.js'

const wrap = (code) => '```js\n' + code + '\n```'
const edit = (left, right) => '<<<<<<< SEARCH\n' + left + '\n=======\n' + right + '\n>>>>>>> REPLACE'
test('text editing keeps the original newline style and rejects ambiguous or incomplete edits', () => {
  assert.equal(readTextEdit('a\r\nb\r\n', 'code', wrap('a\nc')), 'a\r\nc\r\n')
  assert.equal(readTextEdit('a\nb', 'code', wrap('a\nc')), 'a\nc')
  assert.equal(readTextEdit('x\r\ny\r\nz', 'block', edit('x\ny', 'a\nb')), 'a\r\nb\r\nz')
  assert.equal(readTextEdit('x', 'block', wrap(edit('x', '$&'))), '$&')
  for (const s of ['not code', wrap('a') + '\n' + wrap('b'), '```js\nx', '```js\nx\n```\nMore'])
    assert.throws(() => readTextEdit('b', 'code', s))
  for (const s of [edit('no', 'x'), edit('x', 'y') + '\n' + edit('y', 'z'), edit('x', 'x')])
    assert.throws(() => readTextEdit('zxy', 'block', s))
  assert.throws(() => readTextEdit('xx', 'block', edit('x', 'y')), /than once/)
})
test('plain text proposals require failure on the search split and explicit opt-in', async () => {
  const suite = await loadSuite('runner')
  const base = {
    split: 'search',
    id: 'x',
    status: 'pass',
    tools: [],
    turns: [],
    edited: true,
    visible: [1, 1],
    hidden: [1, 1],
  }
  const pool = [{ policy: { mode: 'file' }, rows: [base] }]
  assert.equal(textProposals(pool, new Set()).length, 0)
  base.split = 'validation'
  assert.throws(() => textProposals(pool, new Set()), /search/)
  for (const arg of ['--agent ollama --text', '--agent auto --text --generations 1', '--text']) {
    assert.throws(() => parse(('evolve --model m --budget 20m ' + arg).split(' ')))
  }
  for (const text of [false, true]) {
    const m = identity({ agent: 'auto' }, suite, { width: 3, generations: 2, text, repeats: 2 })
    const g = plan(m)
    const choices = new Set()
    let n = g.next()
    while (!n.value.freeze) {
      const { task, policy } = n.value
      choices.add(policy.mode)
      const ok = policy.mode === 'code'
      n = g.next({
        ...base,
        split: 'search',
        id: task.id,
        bytes: task.bytes,
        ms: 10,
        tokens: 10,
        status: ok ? 'pass' : 'failed-tests',
        failure: ok ? undefined : 'load-error',
        visible: [Number(ok), 1],
      })
    }
    assert.equal(choices.has('code'), text)
    assert.equal(choices.has('block'), text)
    if (text) assert.equal(n.value.selected.mode, 'code')
  }
})
test('plain code requests carry no JSON schema or private checks', async (t) => {
  const seen = []
  const app = createServer(async (req, res) => {
    let raw = ''
    for await (const c of req) raw += c
    seen.push(JSON.parse(raw))
    res.end(
      JSON.stringify({
        done: true,
        prompt_eval_count: 9,
        eval_count: 6,
        message: { content: wrap('export default x=>x+1') },
      }),
    )
  })
  t.after(() => app.close())
  const task = {
    id: 'inc',
    family: 'inc',
    path: 'index.js',
    entry: 'default',
    split: 'validation',
    source: 'export default x=>x',
    issue: 'Increment.',
    visible: [[[0], 1]],
    hidden: [[[95428], 95429]],
  }
  const { row } = await executeJob({
    task,
    policy: { mode: 'code' },
    host: await listen(app),
    model: 'mock',
    steps: 4,
    agent: 'auto',
    round: 2,
    timeout: 5000,
  })
  assert.equal(row.status, 'pass')
  assert.equal(seen.length, 1)
  assert.ok(!Object.hasOwn(seen[0], 'format'))
  assert.doesNotMatch(JSON.stringify(seen), /95428/)
  assert.equal(seen[0].options.seed, 2018)
})
