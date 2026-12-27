import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { capture, commits, fileName, loadSuite, verifySuite } from '../src/history.js'
import { invokeExport } from '../src/judge.js'
import { patch } from '../src/patch.js'
import { unified } from '../src/repair.js'
import { sha } from '../src/pack.js'

const base = (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'history-'))
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }))
  const git = (...cmd) =>
    execFileSync(
      'git',
      [
        '-c',
        'core.autocrlf=false',
        '-c',
        'core.hooksPath=.disabled',
        '-c',
        'commit.gpgsign=false',
        '-c',
        'user.name=Test',
        '-c',
        'user.email=test@example.org',
        ...cmd,
      ],
      { cwd: dir, encoding: 'utf8', windowsHide: true },
    )
  git('init', '-q')
  return { dir, git }
}
test('all upstream parents fail a public and a private test with regression coverage', async () => {
  const s = await loadSuite()
  assert.equal(s.hash, 'a02a5897f39652c1b6af177038db8dd6dae48cda3a5dbccbbc5f273c506c4869')
  assert.equal(s.search.length, 4)
  assert.equal(s.validation.length, 10)
  assert.equal(new Set(s.tasks.map((t) => t.origin.repository)).size, 14)
  assert.ok(s.tasks.every((t) => t.origin.fixedHash !== sha(t.source)))
})
test('captures from both Git objects without disturbing dirty files or exposing the fix', async (t) => {
  const { dir, git } = base(t)
  const file = join(dir, 'lib.js')
  const before = 'import {one} from "./one.js"; export default n=>n'
  writeFileSync(file, before)
  writeFileSync(join(dir, 'one.js'), 'export const one=1')
  git('add', '.')
  git('commit', '-qm', 'add example')
  const parent = git('rev-parse', 'HEAD').trim()
  writeFileSync(
    file,
    'import {one} from "./one.js"; export default n=>Math.max(n,one) // private-reference',
  )
  git('commit', '-qam', 'clip to one')
  const [meta] = commits(dir)
  assert.deepEqual(meta.files, ['lib.js'])
  writeFileSync(file, 'dirty')
  const spec = {
    id: 'clip',
    family: 'clip',
    split: 'search',
    repo: '.',
    path: 'lib.js',
    issue: 'Clip to one.',
    fix: meta.fix,
    visible: [[-2]],
    hidden: [[-4], [2]],
    context: ['one.js'],
  }
  const result = await capture(spec, dir)
  assert.equal(result.source, before)
  assert.equal(result.origin.parent, parent)
  assert.deepEqual(result.hidden, [
    [[-4], 1],
    [[2], 2],
  ])
  assert.equal(readFileSync(file, 'utf8'), 'dirty')
  assert.ok(!JSON.stringify(result).includes('private-reference'))
  await assert.rejects(capture({ ...spec, fix: '--all' }, dir), /commit/)
  await assert.rejects(capture({ ...spec, hidden: [[-2], [3]] }, dir), /Repeated/)
  await assert.rejects(capture({ ...spec, visible: [[3]] }, dir), /visible/)
  await assert.rejects(capture({ ...spec, hidden: [[-6], [-3]] }, dir), /regression/)
})
test('repository, file and family leakage across the split are rejected', async () => {
  const { search, validation } = await loadSuite()
  for (const alter of [
    { origin: { ...validation[0].origin, repository: search[0].origin.repository } },
    { source: search[0].source },
    { family: search[0].family },
  ]) {
    await assert.rejects(
      verifySuite({
        schema: 'agent-autotune/suite-1',
        tasks: [search[0], { ...validation[0], ...alter }],
      }),
      /shared/,
    )
  }
})
test('the VM handles CommonJS, named ES exports, inputs and bounded failures', async () => {
  assert.deepEqual(
    await invokeExport('module.exports=x=>[x, typeof process, typeof fetch]', 'commonjs', [1]),
    { value: [1, 'undefined', 'undefined'] },
  )
  assert.deepEqual(await invokeExport('export function fn(a){return {answer:a}}', 'fn', [42]), {
    value: { answer: 42 },
  })
  for (const source of [
    'while(true){}',
    'export default ()=>{for(;;){}}',
    'export default async()=>false',
    'export default ()=>NaN',
    'import x from "node:fs";export default()=>x',
    'export const f=1',
    'export default ()=>{throw 42}',
  ]) {
    assert.ok((await invokeExport(source, 'default', [])).failure)
  }
})
test('paths must stay in the named workspace and cannot select config or metadata', () => {
  for (const name of [
    '../target.js',
    '.git/config',
    'a/.env',
    '/test.js',
    'a.b/../a.js',
    'C:\\test.js',
    'lib/CON.js',
    'node_modules/a.js',
    'opencode.json',
    'sub/AGENTS.md',
    'a./file.js',
    'a//b.js',
    'a.json\\x00',
  ]) {
    assert.throws(() => fileName(name))
  }
  assert.equal(fileName('src/lib-v2/my.file.js'), 'src/lib-v2/my.file.js')
})
test('edits preserve CRLF, require a unique literal match and reject unknown fields', () => {
  assert.equal(
    patch('a\r\nb\r\n', 'range', { first: 1, last: 1, replacement: '1\n2' }),
    '1\r\n2\r\nb\r\n',
  )
  assert.equal(patch('foo', 'exact', { before: 'foo', after: '$&bar' }), '$&bar')
  assert.throws(() => patch('aaaa', 'exact', { before: 'aaa', after: 'b' }), /more/)
  assert.throws(() => patch('a', 'range', { first: 1, last: 4, replacement: 'foo' }), /outside/)
  assert.throws(() => patch('f', 'file', { source: 'a', path: 'other.js' }), /fields/)
  assert.throws(() => patch('a', 'file', { source: 'a' }), /No change/)
})
test('reviewable patches round trip through Git, including missing final newline', (t) => {
  const { dir, git } = base(t)
  const file = join(dir, 'index.js')
  for (const [before, after] of [
    ['one', 'two'],
    ['first\nlast\n', 'first\nnew\nlast\n'],
    ['a\r\nb\r\n', 'a\r\nB\r\n'],
    ['x\ny', 'x\ny\n'],
    ['1\n2\n3\n4\n5\n6\n7\n8\n9', '1\n2\n3\n4\nx\n6\n7\n8\n9'],
  ]) {
    writeFileSync(file, before)
    writeFileSync(join(dir, 'edit.diff'), unified('index.js', before, after))
    git('apply', '--check', 'edit.diff')
    git('apply', 'edit.diff')
    assert.equal(readFileSync(file, 'utf8'), after)
  }
})
test('nested fixtures resolve imports relative to the target file', async () => {
  const files = {
    'src/math/helper.js': 'import n from "../n.js"; export const add=x=>x+n',
    'src/n.js': 'export default 3',
  }
  const src = 'import {add} from "./helper.js";export default x=>add(x)'
  assert.deepEqual(await invokeExport(src, 'default', [2], files, 'src/math/index.js'), { value: 5 })
  assert.equal(
    (await invokeExport(src, 'default', [2], files, 'src/other/index.js')).failure,
    'load-error',
  )
})
