import { createHash, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import variant from '@jitl/quickjs-wasmfile-release-sync'
import { newQuickJSWASMModuleFromVariant } from 'quickjs-emscripten-core'

export const sha = (data) => createHash('sha256').update(data).digest('hex')
export const builtin = new URL('../examples/maintenance.json', import.meta.url)
const transfer = new URL('../examples/transfer.json', import.meta.url)
export const transferHash = sha(JSON.stringify(JSON.parse(readFileSync(transfer, 'utf8'))))
const name = /^[a-z][a-z0-9-]{0,47}$/
const primitive = (x) => typeof x === 'string' || typeof x === 'boolean' || Number.isFinite(x)
export const engine = newQuickJSWASMModuleFromVariant(variant)

// No Node bindings, imports, expected values or test runner inside the guest.
// Recreate the runtime for each input so one test cannot influence the next.
async function invoke(source, fn, args) {
  const module = await engine
  const vm = module.newContext()
  const deadline = performance.now() + 100
  vm.runtime.setMemoryLimit(8 * 1024 * 1024)
  vm.runtime.setMaxStackSize(256 * 1024)
  vm.runtime.setInterruptHandler(() => performance.now() > deadline)
  try {
    const load = vm.evalCode('"use strict";\n' + source, 'source.js', { type: 'global' })
    if (load.error) {
      load.error.dispose()
      return { error: 'Could not load source.js', failure: 'load-error' }
    }
    load.value.dispose()
    const result = vm.evalCode(`${fn}(...${JSON.stringify(args)})`)
    if (result.error) {
      result.error.dispose()
      return { error: 'Function threw or exceeded its limit', failure: 'call-error' }
    }
    try {
      if (!['number', 'boolean', 'string'].includes(vm.typeof(result.value))) {
        return { error: 'Expected a primitive return value', failure: 'unexpected-value' }
      }
      const value = vm.dump(result.value)
      return primitive(value)
        ? { value }
        : { error: 'Invalid return value', failure: 'unexpected-value' }
    } finally {
      result.value.dispose()
    }
  } finally {
    vm.dispose()
  }
}

export async function grade(source, fn, cases) {
  if (!/^[a-zA-Z_]\w{0,63}$/.test(fn)) throw Error('Invalid function name')
  if (!source || Buffer.byteLength(source) > 32_768)
    return {
      passed: 0,
      total: cases.length,
      error: 'Missing or oversized source.js',
      failure: 'missing-source',
    }
  let passed = 0
  let error
  for (const [args, expected] of cases) {
    const result = await invoke(source, fn, args)
    if (result.error)
      return { passed, total: cases.length, error: result.error, failure: result.failure }
    if (isDeepStrictEqual(result.value, expected)) passed++
    else
      error ??= `${fn}(${JSON.stringify(args).slice(1, -1)}) expected ${JSON.stringify(expected)}, got ${JSON.stringify(result.value).slice(0, 180)}`
  }
  return { passed, total: cases.length, ...(error && { error, failure: 'unexpected-value' }) }
}

export async function loadPack(file = builtin) {
  if (file === 'transfer') file = transfer
  const tasks = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
  if (!Array.isArray(tasks) || tasks.length < 2 || tasks.length > 100)
    throw Error('A pack needs 2–100 tasks')
  const ids = new Set()
  const families = new Map()
  for (const t of tasks) {
    if (typeof t?.id !== 'string' || !name.test(t.id) || ids.has(t.id))
      throw Error('Invalid or duplicate task id')
    ids.add(t.id)
    const fail = (why) => {
      throw Error(`${t.id} — ${why}`)
    }
    if (
      !['search', 'validation'].includes(t.split) ||
      typeof t.family !== 'string' ||
      !name.test(t.family)
    )
      fail('Invalid split or family')
    if (families.has(t.family) && families.get(t.family) !== t.split) fail('Task family crosses splits')
    families.set(t.family, t.split)
    for (const k of ['source', 'issue', 'fn']) {
      if (typeof t[k] !== 'string' || !t[k].trim() || t[k].length > 4000) fail(`Bad ${k}`)
    }
    if (!/^[a-zA-Z_]\w{0,63}$/.test(t.fn) || /[\u0000-\u001F]/.test(t.issue))
      fail('Invalid function or issue')
    const inputs = new Set()
    for (const group of [t.visible, t.hidden]) {
      if (!Array.isArray(group) || !group.length || group.length > 40)
        fail('Supply 1–40 cases per group')
      for (const pair of group) {
        if (!Array.isArray(pair) || pair.length !== 2 || !Array.isArray(pair[0]) || !primitive(pair[1]))
          fail('Use [arguments, expected primitive] cases')
        const key = JSON.stringify(pair[0])
        if (key.length > 4096 || inputs.has(key)) fail('Oversized or duplicate input')
        inputs.add(key)
      }
    }
    const before = await grade(t.source, t.fn, t.visible)
    if (before.passed === before.total) fail('The starting code already passes')
  }
  if (!tasks.some((t) => t.split === 'search') || !tasks.some((t) => t.split === 'validation'))
    throw Error('Both splits are required')
  return { tasks, hash: sha(JSON.stringify(tasks)) }
}

export function smokeTask() {
  const token = randomBytes(5).toString('hex')
  return {
    id: 'build-id',
    family: 'provenance',
    split: 'check',
    fn: 'buildId',
    issue:
      'The release stamp is stale. Return the current build ID from the comment in source.js as a string.',
    source: `// Current build ID: ${token}\nfunction buildId() {\n  return "stale";\n}\n`,
    visible: [[[], token]],
    hidden: [[[1], token]],
    token,
  }
}

export function promptFor(task) {
  return `${task.issue} Read source.js, fix ${task.fn} in that file and call checks_run to test the change. Keep the function name. Use the available tools. Stop after tests pass.`
}
