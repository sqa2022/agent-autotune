import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { parseArgs } from 'node:util'
import assert from 'node:assert/strict'
import { signature } from '../src/retry.js'

const { values } = parseArgs({ options: { fetch: { type: 'boolean' }, project: { type: 'string' } } })
if (Boolean(values.fetch) === Boolean(values.project)) throw Error('Use --fetch or --project PATH')
const source = JSON.parse(readFileSync('examples/retries/source.json', 'utf8'))
assert.equal(source.repository, 'Johin2/iterative-code-repair')
assert.match(source.commit, /^[0-9a-f]{40}$/)
const sets = { humaneval: [], mbpp: [] }
let excluded = 0
for (const [file, expected] of Object.entries(source.files)) {
  assert.match(file, /^results\/(?:vertex\/)?[a-zA-Z0-9_.-]+\.json$/)
  const url = 'https://raw.githubusercontent.com/' + source.repository + '/' + source.commit + '/' + file
  let data
  if (values.fetch) {
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(30000) })
    if (!response.ok) throw Error(file + ' · HTTP ' + response.status)
    data = Buffer.from(await response.arrayBuffer())
  } else data = readFileSync(resolve(values.project, file))
  const blob = createHash('sha1')
    .update('blob ' + data.length + '\0')
    .update(data)
    .digest('hex')
  assert.equal(blob, expected, file + ' · Git object changed')
  const set = file.endsWith('_mbpp.json') ? 'mbpp' : 'humaneval'
  const input = JSON.parse(data.toString('utf8'))
  assert.equal(input.length, set === 'mbpp' ? 257 : 164)
  for (const entry of input) {
    const { task_id: id, model, rounds, final_passed: passed } = entry
    assert.equal(rounds.length, entry.total_rounds)
    assert.equal(rounds.at(-1).passed, passed)
    assert.ok(rounds.length > 0 && rounds.length <= 5)
    if (rounds.some((r) => r.error_type === 'api_error' || !(r.usage.total_tokens > 0))) {
      excluded++
      continue
    }
    let prior = null
    const steps = rounds.map((r, i) => {
      assert.equal(r.round, i)
      assert.equal(r.passed, passed && i === rounds.length - 1)
      const current = signature(r.error_message ?? '')
      const same = current !== '' && prior === current
      prior = current
      return {
        event: r.passed ? 'pass' : r.error_type,
        tokens: r.usage.total_tokens,
        ...(same ? { same: true } : {}),
      }
    })
    sets[set].push({ id: String(id), model, passed, steps })
  }
}
for (const [name, rows] of Object.entries(sets)) {
  const expected = readFileSync('examples/retries/' + name + '.jsonl', 'utf8')
  const serialized = rows.map((r) => JSON.stringify(r)).join('\n') + '\n'
  assert.ok(serialized === expected, name + ' reproduction failed')
  console.log(name, rows.length, 'traces · byte-identical')
}
console.log('Excluded', excluded, 'incomplete traces')
