import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { sha } from './pack.js'
import { validEntry, assessFile, invokeExport } from './judge.js'

const builtIn = new Map(
  ['history', 'runner', 'fresh'].map((id) => [
    id,
    new URL('../examples/' + id + '.json', import.meta.url),
  ]),
)
const suiteNames = new Map([
  ['a02a5897f39652c1b6af177038db8dd6dae48cda3a5dbccbbc5f273c506c4869', 'history'],
  ['b912133e03626c7cb25ffa6b0cf40fb13d2ed3d942f7dee0c34f388ece084d14', 'runner'],
  ['207cb0be173bb028f7117f278af54661efe04935abd64907e81c1c9823f13710', 'fresh'],
])
export const builtinSuite = (hash) => suiteNames.get(hash)
const slug = /^[a-z0-9][a-z0-9-]{0,54}$/
export const readJson = (path) => JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''))
export function fileName(path) {
  if (
    typeof path !== 'string' ||
    path.length > 190 ||
    !/^([a-zA-Z0-9_-][a-zA-Z0-9_.-]*\/)*[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\.(?:[cm]?js|json|ts|tsx|py|go|rs|java|rb|jsx|md|txt|css|html|vue|svelte|toml|yaml|yml)$/.test(
      path,
    ) ||
    path
      .split('/')
      .some(
        (p) =>
          /^(?:nul|con|com\d|lpt\d|prn|aux|node_modules|agents\.md|opencode\.json|package\.json)(?:$|\.)/i.test(
            p,
          ) || p.endsWith('.'),
      )
  )
    throw Error('Use a project-relative source path with / separators')
  return path
}
export function git(repo, ...args) {
  return execFileSync('git', ['-C', repo, '--no-pager', ...args], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 20000,
    maxBuffer: 2 ** 21,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: '0',
      GIT_NO_LAZY_FETCH: '1',
      GIT_NO_REPLACE_OBJECTS: '1',
    },
  })
}
export function commits(repo = '.', limit = 40) {
  const out = git(
    repo,
    'log',
    '--no-merges',
    '--no-renames',
    '--format=%x1e%H%x1f%s',
    '--name-only',
    '--diff-filter=M',
    '-n',
    String(limit),
    '--',
    '*.js',
    '*.mjs',
    '*.cjs',
  )
  return out
    .split('\x1e')
    .filter(Boolean)
    .flatMap((chunk) => {
      const [head, ...paths] = chunk.trim().split('\n')
      const [fix, subject] = head.split('\x1f')
      const files = paths.filter(
        (p) =>
          p &&
          !/(^|\/)(__tests__|test[s]?|dist|vendor|node_modules|coverage|fixtures)(\/|[.])|\.(min|spec|test)\.[mc]?js$/.test(
            p,
          ),
      )
      return files.length && files.length <= 3 ? [{ fix, subject, files }] : []
    })
}
function shape(t) {
  if (
    !slug.test(t.id) ||
    typeof t.id !== 'string' ||
    !slug.test(t.family) ||
    typeof t.family !== 'string' ||
    !['search', 'validation'].includes(t.split)
  )
    throw Error('Invalid id, family or split')
  if (
    typeof t.issue !== 'string' ||
    !t.issue.trim() ||
    t.issue.length > 1400 ||
    /[\x00-\x1F]/.test(t.issue)
  )
    throw Error('Use a one-line issue')
  fileName(t.path)
  if (!/\.[cm]?js$/.test(t.path) || !validEntry(t.entry))
    throw Error('Expected a JavaScript path and export name or commonjs')
  const paths = new Set([t.path.toLowerCase()])
  for (const f of Object.keys(t.files ?? {})) {
    const key = fileName(f).toLowerCase()
    if (paths.has(key) || typeof t.files[f] !== 'string') throw Error('Duplicate file or invalid module')
    paths.add(key)
  }
  if (paths.size > 33 || JSON.stringify(t.files ?? {}).length > 128000)
    throw Error('Too many context files')
}
async function checkCases(t) {
  const seen = new Set()
  for (const group of ['visible', 'hidden']) {
    if (
      !Array.isArray(t[group]) ||
      t[group].length < (group === 'hidden' ? 2 : 1) ||
      t[group].length > 64
    )
      throw Error('Supply at least one public and two private cases')
    for (const pair of t[group]) {
      if (
        !Array.isArray(pair) ||
        pair.length !== 2 ||
        !Array.isArray(pair[0]) ||
        JSON.stringify(pair).length > 8192
      )
        throw Error('Expected [arguments, expected JSON value]')
      const key = JSON.stringify(pair[0])
      if (seen.has(key)) throw Error('Repeated input')
      seen.add(key)
    }
    const before = await assessFile(t, t.source, group)
    if (before.counts[0] === before.counts[1]) throw Error(group + ' does not catch the original defect')
    if (group === 'hidden' && !before.counts[0])
      throw Error('Include a private regression case that already passes')
  }
}

// Both snapshots come directly from Git objects. No checkout, install, test
// command or repository hook runs. Only the old file and expected values ship.
export async function capture(spec, repo = '.') {
  const { id, family, split, path, entry = 'default', issue } = spec
  if (!/^[0-9a-f]{7,64}$/.test(spec.fix)) throw Error('Use a fix commit hash')
  const fix = git(repo, 'rev-parse', '--verify', spec.fix + '^{commit}').trim()
  const parent = git(repo, 'rev-parse', '--verify', fix + '^1').trim()
  const read = (version, file) => git(repo, 'show', version + ':' + fileName(file))
  const source = read(parent, path),
    fixed = read(fix, path)
  const files = {}
  for (const f of spec.context ?? []) {
    files[f] = read(parent, f)
    if (read(fix, f) !== files[f]) throw Error('A context file also changed in this commit')
  }
  if (!fixed || !source || source === fixed || [fixed, source].some((s) => Buffer.byteLength(s) > 65536))
    throw Error('Expected a modified module of at most 64 KiB')
  const task = {
    id,
    family,
    split,
    path,
    entry,
    issue,
    source,
    files,
    origin: { parent, fix, fixedHash: sha(fixed) },
  }
  shape(task)
  if (spec.repository) {
    if (!/^[\w-]+\/[\w.-]+$/.test(spec.repository)) throw Error('Supply an owner/repository slug')
    task.origin.repository = spec.repository
  }
  for (const group of ['visible', 'hidden']) {
    task[group] = []
    if (!Array.isArray(spec[group]) || spec[group].length > 64)
      throw Error('Expected up to 64 argument lists per group')
    for (const args of spec[group]) {
      if (!Array.isArray(args) || JSON.stringify(args).length > 4096)
        throw Error('Supply JSON arrays of arguments')
      const a = await invokeExport(fixed, entry, args, files, path)
      const b = await invokeExport(fixed, entry, args, files, path)
      if (a.failure || !isDeepStrictEqual(a, b))
        throw Error(
          'Fixed module failed or returned an unstable value: ' + (a.failure ?? 'nondeterministic'),
        )
      task[group].push([args, a.value])
    }
  }
  await checkCases(task)
  return task
}
export async function loadSuite(path = 'history') {
  return verifySuite(readJson(builtIn.get(path) ?? path))
}
export async function verifySuite(data) {
  if (
    data.schema !== 'agent-autotune/suite-1' ||
    !Array.isArray(data.tasks) ||
    data.tasks.length < 2 ||
    data.tasks.length > 120
  )
    throw Error('Use a captured suite with 2–120 tasks')
  const ids = new Set(),
    splits = new Map()
  for (const t of data.tasks) {
    shape(t)
    if (
      ids.has(t.id) ||
      typeof t.source !== 'string' ||
      !t.source ||
      Buffer.byteLength(t.source) > 65536
    )
      throw Error('Duplicate task or invalid source')
    ids.add(t.id)
    for (const k of [
      'family:' + t.family,
      'origin:' + t.origin?.repository,
      'file:' + sha(t.source),
      'fix:' + t.origin?.fix,
    ]) {
      if (k.endsWith(':undefined')) continue
      if (splits.has(k) && splits.get(k) !== t.split)
        throw Error('Task group shared across search and validation')
      splits.set(k, t.split)
    }
    try {
      await checkCases(t)
    } catch (e) {
      throw Error(t.id + ' — ' + e.message)
    }
  }
  const search = data.tasks.filter((t) => t.split === 'search'),
    validation = data.tasks.filter((t) => t.split === 'validation')
  if (!search.length || !validation.length) throw Error('Both splits are required')
  return { hash: sha(JSON.stringify(data)), search, validation, tasks: data.tasks }
}

export async function captureAll(spec, root = '.') {
  const tasks = []
  for (const s of spec) {
    try {
      tasks.push(await capture(s, resolve(root, s.repo ?? '.')))
    } catch (e) {
      throw Error(s.id + ' — ' + e.message)
    }
  }
  return { schema: 'agent-autotune/suite-1', tasks }
}
