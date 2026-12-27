import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import maintenance from './solutions.json' with { type: 'json' }
import transfer from './transfer-solutions.json' with { type: 'json' }
import { grade, loadPack, smokeTask, promptFor } from '../src/pack.js'

const answers = { ...maintenance, ...transfer }
const { tasks } = await loadPack()
const more = await loadPack(new URL('../examples/transfer.json', import.meta.url))
for (const task of [...tasks, ...more.tasks]) {
  test(`${task.id} starts red and has a working repair`, async () => {
    const cases = [...task.visible, ...task.hidden]
    const before = await grade(task.source, task.fn, task.visible)
    const after = await grade(answers[task.id], task.fn, cases)
    assert.ok(before.passed < before.total)
    assert.deepEqual(after, { passed: cases.length, total: cases.length })
  })
}
test('the grader distinguishes malformed files, exceptions and wrong answers', async () => {
  for (const [source, failure] of [
    ['', 'missing-source'],
    ['function f(){', 'load-error'],
    ['function f(){throw 1}', 'call-error'],
    ['function f(){return null}', 'unexpected-value'],
    ['function f(){return 2}', 'unexpected-value'],
  ]) {
    assert.equal((await grade(source, 'f', [[[], 42]])).failure, failure)
  }
})
test('hidden inputs never appear in the smoke instruction', () => {
  const t = smokeTask()
  assert.notEqual(t.token, smokeTask().token)
  assert.equal(promptFor(t).includes(t.token), false)
})
test('guest has no Node bindings and cannot persist globals between tests', async () => {
  const good =
    'function f() {return typeof process + typeof require + typeof fetch + (globalThis.i = (globalThis.i ?? 0) + 1)}'
  const tests = [1, 2].map((i) => [[i], 'undefinedundefinedundefined1'])
  assert.equal((await grade(good, 'f', tests)).passed, 2)
})
test('bounded execution rejects a loop, an object and invalid syntax', async () => {
  for (const c of [
    'for (;;) {}',
    'function f() {return {x:42}}',
    'function f(',
    'throw 1',
    ' '.repeat(32769),
  ]) {
    assert.equal((await grade(c, 'f', [[[], 42]])).passed, 0)
  }
  await assert.rejects(grade('function f() {}', 'f);evil(', [[[], 1]]), /function name/)
})
test('reject duplicate tasks, cross-split families, repeated inputs and already passing code', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pack-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'pack.json')
  for (const [patch, match] of [
    [{ id: tasks[0].id }, /duplicate/],
    [{ family: tasks[0].family }, /crosses/],
    [{ hidden: tasks[2].visible }, /duplicate/],
    [{ source: answers[tasks[2].id] }, /already passes/],
  ]) {
    writeFileSync(file, JSON.stringify([tasks[0], { ...tasks[2], ...patch }]))
    await assert.rejects(loadPack(file), match)
  }
})
