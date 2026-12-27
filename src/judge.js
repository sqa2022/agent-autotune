import { isDeepStrictEqual } from 'node:util'
import { engine } from './pack.js'

// Take a reference to the serializer before evaluating the module. The grader
// never sends expected values into QuickJS and starts a new heap for every call.
export const validEntry = (name) =>
  typeof name === 'string' && /^(?:commonjs\.)?[a-zA-Z_$][\w$]{0,60}$/.test(name)
export async function invokeExport(source, entry, args, files = {}, path = 'entry.js') {
  if (!source || Buffer.byteLength(source) > 64 * 1024) return { failure: 'missing-source' }
  const vm = (await engine).newContext()
  const deadline = performance.now() + 150
  vm.runtime.setMemoryLimit(12 * 1024 * 1024)
  vm.runtime.setMaxStackSize(256 * 1024)
  vm.runtime.setInterruptHandler(() => performance.now() > deadline)
  const disposables = []
  const keep = (handle) => {
    disposables.push(handle)
    return handle
  }
  let stage = 'load-error'
  try {
    if (Object.keys(files).length)
      vm.runtime.setModuleLoader((name) => {
        if (!Object.hasOwn(files, name)) throw Error('Module outside fixture')
        return files[name]
      })
    const caller = keep(
      vm.unwrapResult(
        vm.evalCode(String.raw`((stringify, parse, apply) => (fn, raw) => {
      const result = apply(fn, undefined, parse(raw))
      if (result && typeof result.then === 'function') throw new TypeError('Asynchronous export')
      if (typeof result==='number' && !Number.isFinite(result)) throw new TypeError('Nonfinite result')
      const s = stringify(result)
      return s && s.length <= 16384 ? s : undefined
    })(JSON.stringify, JSON.parse, Reflect.apply)`),
      ),
    )
    const common = entry === 'commonjs' || entry.startsWith('commonjs.')
    const code = common
      ? `(function(){const module={exports:{}}; const exports=module.exports;\n${source}\n;return module.exports})()`
      : source
    const mod = keep(vm.unwrapResult(vm.evalCode(code, path, { type: common ? 'global' : 'module' })))
    const fn = entry === 'commonjs' ? mod : keep(vm.getProp(mod, common ? entry.slice(9) : entry))
    if (vm.typeof(fn) !== 'function') return { failure: 'missing-export' }
    const raw = keep(vm.newString(JSON.stringify(args)))
    stage = 'call-error'
    const result = keep(vm.unwrapResult(vm.callFunction(caller, vm.undefined, fn, raw)))
    if (vm.typeof(result) !== 'string') return { failure: 'unsupported-return' }
    return { value: JSON.parse(vm.getString(result)) }
  } catch {
    return { failure: stage }
  } finally {
    for (const handle of disposables.reverse()) handle.dispose()
    vm.dispose()
  }
}

export async function assessFile(task, source, group) {
  const cases = task[group]
  const counts = [0, cases.length]
  let failure, message
  for (const [args, expected] of cases) {
    const result = await invokeExport(source, task.entry, args, task.files, task.path)
    if (!result.failure && isDeepStrictEqual(result.value, expected)) {
      counts[0]++
    } else {
      failure ??= result.failure ?? 'unexpected-value'
      if (group === 'visible')
        message ??=
          'Input ' +
          JSON.stringify(args).slice(0, 450) +
          ' expected ' +
          JSON.stringify(expected).slice(0, 300) +
          ' got ' +
          (result.failure ?? JSON.stringify(result.value).slice(0, 300))
    }
  }
  return { counts, ...(failure && { failure }), ...(message && { message }) }
}
