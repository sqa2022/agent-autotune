import { execFileSync, spawn } from 'node:child_process'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createInterface } from 'node:readline'
import { bridge, safeTool } from './wire.js'
import { profile, observed } from './profiles.js'
import { grade, promptFor, sha } from './pack.js'

const mcp = fileURLToPath(new URL('check-server.js', import.meta.url))

export function resolveBinary(binary = process.env.OPENCODE_BIN || 'opencode') {
  if (binary.includes('/') || binary.includes('\\')) return resolve(binary)
  if (process.platform === 'win32' && binary === 'opencode') {
    for (const dir of process.env.PATH.split(';')) {
      for (const relative of [
        'opencode.exe',
        'node_modules/opencode-ai/bin/opencode.exe',
        'node_modules/opencode-ai/node_modules/opencode-windows-x64/bin/opencode.exe',
        'node_modules/opencode-windows-x64/bin/opencode.exe',
      ]) {
        const path = join(dir, relative)
        if (dir && existsSync(path)) return path
      }
    }
  }
  return binary
}

export function version(binary) {
  try {
    const v = execFileSync(binary, ['--version'], {
      encoding: 'utf8',
      timeout: 12000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim()
    if (!/^1\.\d+\.\d+/.test(v)) throw Error('This adapter requires OpenCode 1.x. Tested with 1.19.6.')
    return v
  } catch (e) {
    if (!e.code && !e.status && !e.signal) throw e
    throw Error('OpenCode could not start. Install OpenCode 1.x or pass --opencode /path/to/opencode.')
  }
}

export function environment(root, config) {
  const env = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (/^(path|systemroot|windir|pathext|comspec|programfiles(\(x86\))?|lang|lc_all|term)$/i.test(key))
      env[key] = value
  }
  return {
    ...env,
    CI: '1',
    HOME: root,
    USERPROFILE: root,
    XDG_CONFIG_HOME: join(root, 'config'),
    XDG_DATA_HOME: join(root, 'data'),
    XDG_CACHE_HOME: join(root, 'cache'),
    XDG_STATE_HOME: join(root, 'state'),
    APPDATA: join(root, 'appdata'),
    LOCALAPPDATA: join(root, 'local'),
    TMPDIR: root,
    TEMP: root,
    TMP: root,
    OPENCODE_CONFIG_CONTENT: JSON.stringify(config),
    OPENCODE_DISABLE_PROJECT_CONFIG: '1',
    OPENCODE_DISABLE_AUTOUPDATE: '1',
    OPENCODE_DISABLE_DEFAULT_PLUGINS: '1',
    OPENCODE_DISABLE_CLAUDE_CODE: '1',
    OPENCODE_DISABLE_MODELS_FETCH: '1',
    OPENCODE_DISABLE_LSP_DOWNLOAD: '1',
    OPENCODE_DISABLE_EXTERNAL_SKILLS: '1',
    ...(config.compaction.auto ? {} : { OPENCODE_DISABLE_AUTO_COMPACT: '1' }),
    NO_COLOR: '1',
  }
}

export function isolatedConfig(model, url, settings, steps, cwd, workspace) {
  const only = (file) => {
    const suffix = join(basename(dirname(cwd)), 'work', file)
    return { ['*' + suffix]: 'allow', ['*' + suffix.replaceAll('\\', '/')]: 'allow' }
  }
  return {
    enabled_providers: ['ollama'],
    model: 'ollama/' + model,
    small_model: 'ollama/' + model,
    provider: {
      ollama: {
        npm: '@ai-sdk/openai-compatible',
        name: 'Ollama',
        options: { baseURL: url, apiKey: 'local', timeout: 120000 },
        models: { [model]: { name: model, tool_call: true, limit: { context: 16384, output: 1536 } } },
      },
    },
    share: 'disabled',
    autoupdate: false,
    snapshot: false,
    lsp: false,
    formatter: false,
    compaction: { auto: false },
    permission: {
      '*': 'deny',
      read: {
        '*': 'deny',
        ...Object.assign({}, ...(workspace?.reads ?? ['source.js', 'tests.json']).map(only)),
      },
      edit: workspace?.managed ? 'deny' : { '*': 'deny', ...only(workspace?.target ?? 'source.js') },
      ...(workspace?.managed && { checks_change: 'allow' }),
      checks_run: 'allow',
      external_directory: 'deny',
    },
    mcp: {
      checks: { type: 'local', command: [process.execPath, workspace?.server ?? mcp], enabled: true },
    },
    agent: { title: { disable: true }, summary: { disable: true }, build: { steps, ...settings } },
  }
}

export function runClient(binary, cwd, env, prompt, signal, debug) {
  const events = { tools: [], steps: 0, errors: 0, tokens: [], compactions: 0 }
  return new Promise((resolveRun, reject) => {
    const child = spawn(
      binary,
      ['run', '--pure', '--format', 'json', '--title', 'Autotune', '--agent', 'build', '--', prompt],
      { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true },
    )
    let stderr = ''
    child.stderr.on('data', (data) => {
      if (stderr.length < 3000) stderr += data
    })
    const lines = createInterface({ input: child.stdout })
    lines.on('line', (line) => {
      let e
      try {
        e = JSON.parse(line)
      } catch {
        return
      }
      debug?.(e)
      if (e.type === 'error') events.errors++
      if (e.type === 'tool_use') {
        const ok = e.part?.state?.status === 'completed'
        const err = e.part?.state?.error ?? ''
        const cause = /oldString|old_string/i.test(err)
          ? 'text-mismatch'
          : /permission|prevents you|denied/i.test(err)
            ? 'permission'
            : /must read|read.*first/i.test(err)
              ? 'needs-read'
              : /not found|does not exist/i.test(err)
                ? 'missing-file'
                : 'tool-error'
        events.tools.push({ tool: safeTool(e.part?.tool), ok, ...(!ok && { cause }) })
      }
      if (e.type === 'compaction' || e.part?.type === 'compaction') events.compactions++
      if (e.type === 'step_finish') {
        events.steps++
        events.tokens.push(e.part?.tokens?.total ?? null)
      }
    })
    function stop() {
      if (child.pid && child.exitCode === null) child.kill('SIGKILL')
    }
    signal.addEventListener('abort', stop, { once: true })
    if (signal.aborted) stop()
    child.once('error', reject)
    child.once('close', (code) => {
      signal.removeEventListener('abort', stop)
      if (stderr) debug?.({ stderr })
      resolveRun({ ...events, code })
    })
  })
}

export async function trial({
  binary,
  host,
  model,
  task,
  name,
  round,
  timeout,
  steps,
  signal,
  debug,
  onRequest,
  compact = false,
  noThinking = false,
}) {
  const start = performance.now()
  const timer = AbortSignal.timeout(timeout)
  const abort = AbortSignal.any([timer, signal ?? new AbortController().signal])
  const root = mkdtempSync(join(tmpdir(), 'agent-autotune-'))
  const cwd = join(root, 'work')
  const settings = profile(name, noThinking)
  let proxy
  try {
    mkdirSync(cwd)
    writeFileSync(join(cwd, 'source.js'), task.source)
    writeFileSync(join(cwd, 'tests.json'), JSON.stringify({ fn: task.fn, visible: task.visible }))
    proxy = await bridge({ host, model, signal: abort, profile: settings, token: task.token, onRequest })
    const config = isolatedConfig(model, proxy.url, settings, steps, cwd)
    if (compact) config.compaction = { auto: true, reserved: 2048 }
    const client = await runClient(binary, cwd, environment(root, config), promptFor(task), abort, debug)
    if (signal?.aborted) throw Error('Run interrupted. Resume with --resume.')
    const { turns, errors, tokenReturned } = proxy.trace
    const file = join(cwd, 'source.js')
    const stat = lstatSync(file, { throwIfNoEntry: false })
    const source = stat?.isFile() && stat.size <= 32768 ? readFileSync(file, 'utf8') : ''
    const visible = await grade(source, task.fn, task.visible)
    const hidden = await grade(source, task.fn, task.hidden)
    const applied = observed(name, turns, noThinking)
    const edited = !!source && task.source !== source
    const did = (tool) => client.tools.some((t) => t.ok && t.tool === tool)
    const verified = hidden.passed === hidden.total && visible.passed === visible.total
    const status = timer.aborted
      ? 'timeout'
      : client.code !== 0 || client.errors
        ? 'client-error'
        : errors.length
          ? 'provider-error'
          : !turns.length || !applied
            ? 'unobserved'
            : !turns.some((t) => t.calls.length)
              ? 'no-call'
              : !client.tools.length
                ? 'no-dispatch'
                : !edited
                  ? 'no-edit'
                  : !verified
                    ? 'failed-tests'
                    : task.token && !tokenReturned
                      ? 'missing-result'
                      : 'pass'
    const sum = (a) =>
      a.length && a.every((n) => Number.isSafeInteger(n) && n > 0) ? a.reduce((n, x) => n + x, 0) : null
    const ms = Math.round(performance.now() - start)
    const providerMs =
      turns.length > 0 && turns.every((t) => Number.isFinite(t.requestMs))
        ? turns.reduce((n, t) => n + t.requestMs, 0)
        : null
    return {
      id: task.id,
      family: task.family,
      split: task.split,
      round,
      profile: name,
      status,
      ms,
      providerMs,
      tokens:
        sum(turns.map((t) => t.tokens)) ?? (client.steps === turns.length ? sum(client.tokens) : null),
      applied,
      read: did('read'),
      edited,
      checked: did('checks_run'),
      visible: [visible.passed, visible.total],
      hidden: [hidden.passed, hidden.total],
      ...(!verified && { testFailure: visible.failure ?? hidden.failure }),
      ...(task.token && { tokenReturned }),
      sourceHash: sha(source),
      client,
      turns,
      errors,
    }
  } finally {
    proxy?.close()
    rmSync(root, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 })
  }
}
