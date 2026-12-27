import { parseArgs } from 'node:util'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { inventory, localHost } from './wire.js'
import { resolveBinary, version } from './opencode.js'
import { direct } from './probe.js'
import { canary } from './canary.js'
import { analyzeLog, formatCache } from './cache.js'
import { experiment, release } from './experiment.js'
import { loadPack } from './pack.js'
import { profile } from './profiles.js'
import { readRecord } from './records.js'
import { apply, undo } from './apply.js'
import { html, emit, terminal, seconds } from './report.js'
import { evolve } from './evolution.js'
import { commits, captureAll, verifySuite, readJson, builtinSuite, loadSuite } from './history.js'
import { grade, gradeText, readAnswers, selectJobs, writeJobs, compareGrades } from './exchange.js'
import { stress, stressText } from './stress.js'
import { diffRuns, diffText } from './compare-runs.js'
import { readEvolution, audit, recordings, confirmTransfer, transferText } from './proof.js'
import { printRun, savePage } from './compare-report.js'
import { suggest, savePatch } from './repair.js'
import { serveMCP } from './mcp.js'
import { budgetRun, budgetText, inspectLog, attemptText } from './retry-budget.js'

const help = `Agent Autotune ${release}

Usage
  agent-autotune retries [LOG] --limit 4             Show what each attempt cost and solved
  agent-autotune retries --retain 95                 Learn a stopping rule and test it on new tasks
  agent-autotune evolve --model NAME --budget 30m    Learn from failures on Git revisions
  agent-autotune mine [--project DIR]                List recently changed JS modules
  agent-autotune capture SPEC --out SUITE.json       Turn past commits into a task suite
  agent-autotune export --out jobs.jsonl             Prepare cases for another harness
  agent-autotune grade answers.jsonl                 Score external edits and check regressions
  agent-autotune audit RUN                           Regrade saved edits without a model
  agent-autotune stress RUN                          Check passing edits for regressions
  agent-autotune compare OLD NEW                     List gains and regressions by task
  agent-autotune gate RUN                            Check the result for CI
  agent-autotune fix RUN --file JS --cases TESTS     Return a tested Git patch
  agent-autotune mcp RUN                             Serve comparison tools over stdio
  agent-autotune demo [--model NAME]                 Replay a recorded run offline
  agent-autotune canary                              Test the real client without a model
  agent-autotune doctor                              Check OpenCode and list local models
  agent-autotune check --model NAME                  Verify a fresh file edit
  agent-autotune check --model NAME --task ID        Reproduce one task
  agent-autotune probe --model NAME                  Test streamed tool calls directly
  agent-autotune tune --model NAME --budget 20m      Search, then validate on fresh tasks
  agent-autotune validate --pack FILE                Check a custom task pack
  agent-autotune cache LOG                           Summarize Ollama prompt-cache timings
  agent-autotune report RUN                          Rebuild an offline HTML report
  agent-autotune apply RUN [--write]                 Preview or add a local-tuned agent
  agent-autotune undo [--write]                      Preview or remove an unchanged agent

Options
  --host URL           Ollama on loopback (default $OLLAMA_HOST or 127.0.0.1:11434)
  --opencode PATH      OpenCode 1.x executable (default $OPENCODE_BIN or PATH)
  --out PATH           Run directory or output file (see the command guide)
  --train FILE         Training JSONL for retries (default HumanEval)
  --test FILE          Held-out JSONL for retries (default MBPP)
  --limit N            Inspect a fixed attempt limit (1–64, includes the first call)
  --retain N           Keep at least N percent of retry successes in training (1–100)
  --check              Exit 2 when any test model misses the target or saves no tokens
  --timeout 60s        Deadline per trial or direct probe
  --steps N            Model steps per task (2–12, default 6 for evolve, otherwise 5)
  --recipe NAME        Rerun the settings of a demo on a local model
  --agent NAME         opencode (default), ollama or auto to search both
  --suite FILE         history (default), runner, fresh or a captured JSON suite
  --split NAME         Export or grade validation (default) or search
  --against PATH       Earlier JSONL for grade or the original run for a retest gate
  --task ID            Select one task for check, export or grade
  --generations N      Search rounds after the baseline (1–8, default 2)
  --width N            Proposals per search round (1–4, default 2)
  --partial-credit     Rank changed files by checks passed if search has no solves
  --reuse-search DIR   Regrade a prior local search and rerun validation
  --prior-suite FILE   Use that search unchanged on new validation families
  --text               Try plain code on failed structured edits (--agent auto)
  --keep-edits         Save generated source for local regrading and report diffs
  --all                Include all eight historical comparisons in one demo
  --recording NAME     Offline demo (fresh4, credit4, text4, runner4, direct4, direct7, history4, history7 or instruct)
  --from NAME          First arm for compare (baseline, manual or learned)
  --to NAME            Second arm for compare (both default to learned)
  --verify             Regrade both sides of compare or the input to gate
  --fail-on-loss       Regrade before failing CI on a lost pass or execution error
  --file PATH          Project-relative module for fix or mcp
  --cases PATH         Local JSON file containing issue, entry, visible and hidden
  --repeats 2          Validation rounds per task (1–10)
  --profiles LIST      Choose concise, serial, rewrite or direct (default concise,serial)
  --no-thinking        Request reasoning_effort=none for all arms
  --pack FILE          Set a JSON path, or use transfer for eight fresh tasks
  --profile NAME       Check one profile (default, concise, serial, rewrite or direct)
  --resume             Continue a partial run with the original --out
  --full               Validate even if every search trial timed out
  --project DIR        Project or parent of Git checkouts (default current directory)
  --json               Print machine-readable output
  --help, --version

Demo opens credit4 by default. Use --recording history4 or history7 for OpenCode.
Try --model qwen3:1.7b or qwen3:4b for the original synthetic packs.
Use demo --profile direct or rewrite for the other qwen3:1.7b runs.
RUN is a run directory or its report.json. No settings change during a trial.`

const switches = [
  'json',
  'write',
  'resume',
  'full',
  'no-thinking',
  'help',
  'version',
  'keep-edits',
  'text',
  'partial-credit',
  'verify',
  'fail-on-loss',
  'all',
  'check',
]
const options = Object.fromEntries(
  [
    'host',
    'opencode',
    'model',
    'out',
    'timeout',
    'budget',
    'steps',
    'repeats',
    'agent',
    'suite',
    'split',
    'generations',
    'width',
    'recording',
    'recipe',
    'reuse-search',
    'prior-suite',
    'against',
    'from',
    'to',
    'file',
    'cases',
    'profiles',
    'train',
    'test',
    'limit',
    'retain',
    'pack',
    'project',
    'task',
    'profile',
    ...switches,
  ].map((k) => [k, { type: switches.includes(k) ? 'boolean' : 'string' }]),
)
options.help.short = 'h'
options.version.short = 'v'
const valid = {
  evolve:
    'agent model host opencode suite out timeout budget steps repeats generations width resume keep-edits text partial-credit reuse-search prior-suite recipe',
  retries: 'train test retain out check limit model',
  mine: 'project',
  capture: 'project out',
  export: 'suite split task out',
  grade: 'suite split task project against',
  audit: 'suite out',
  stress: 'suite project',
  gate: 'suite verify against prior-suite',
  compare: 'suite from to verify fail-on-loss',
  fix: 'project file cases host opencode out',
  mcp: 'project file cases host opencode',
  doctor: 'host opencode',
  probe: 'model host timeout',
  demo: 'out model profile recording all',
  canary: 'opencode timeout',
  check: 'model host opencode out timeout steps task pack profile no-thinking',
  tune: 'model host opencode out timeout steps profiles repeats budget pack resume full no-thinking',
  apply: 'project write host opencode',
  undo: 'project write',
  report: 'out suite keep-edits',
  validate: 'pack',
  cache: '',
}

export function duration(value) {
  const match = /^([1-9]\d*)(s|m|h)$/.exec(value)
  if (!match) throw Error('Use a duration like 45s, 20m or 1h.')
  const ms = Number(match[1]) * { s: 1000, m: 60000, h: 3600000 }[match[2]]
  if (ms > 86400000) throw Error('Duration exceeds 24 hours.')
  return ms
}

function integer(value, min, max, name) {
  if (!/^\d+$/.test(value) || +value < min || +value > max)
    throw Error(`--${name} must be ${min}–${max}`)
  return Number(value)
}

export function parse(args) {
  const {
    values: v,
    positionals: [cmd, input, ...rest],
  } = parseArgs({ args, options, allowPositionals: true })
  if (!cmd || v.help || v.version || cmd === 'help') return { cmd: 'help', v }
  if (!Object.hasOwn(valid, cmd)) throw Error(`Unknown command "${cmd}". Run agent-autotune --help.`)
  for (const k of Object.keys(v)) {
    if (k !== 'json' && !valid[cmd].split(' ').includes(k))
      throw Error(`--${k} does not apply to ${cmd}`)
  }
  if (
    cmd === 'compare'
      ? !input || rest.length !== 1
      : rest.length ||
        (cmd !== 'retries' &&
          [
            'report',
            'apply',
            'cache',
            'audit',
            'stress',
            'gate',
            'fix',
            'mcp',
            'capture',
            'grade',
          ].includes(cmd) !== Boolean(input))
  )
    throw Error(`Check the arguments for ${cmd}. See --help.`)
  if (v.all && (v.model || v.profile || v.recording))
    throw Error('Use --all without a model, profile or recording')
  if (v.recipe !== undefined) {
    if (!recordings.has(v.recipe)) throw Error('Choose a built-in historical recording for --recipe')
    const { manifest: m } = readEvolution(v.recipe).data
    // A recipe supplies parameters only. No saved scores, selected policy or
    // source files from the original run are carried over.
    const preset = {
      agent: m.agent,
      width: String(m.width),
      generations: String(m.generations),
      steps: String(m.steps),
      timeout: m.timeout / 1000 + 's',
      repeats: String(m.repeats),
      text: m.text,
      'partial-credit': m.partialCredit,
    }
    for (const [key, value] of Object.entries(preset)) {
      if (Object.hasOwn(v, key)) throw Error('Use either --recipe or --' + key)
      v[key] = value
    }
    v.suite ??= builtinSuite(m.suite)
    v.model ??= m.model.name
  }
  if (['probe', 'tune', 'check', 'evolve'].includes(cmd) && !v.model)
    throw Error('Choose an installed model with --model. Run doctor to list models.')
  if (['tune', 'evolve'].includes(cmd) && !v.budget)
    throw Error('Set a time limit, for example --budget 20m.')
  if (v.text && (v.agent !== 'auto' || Number(v.generations ?? 2) < 2))
    throw Error('Use --text with --agent auto and at least two generations')
  if (v.agent && !['opencode', 'ollama', 'auto'].includes(v.agent))
    throw Error('Use --agent opencode, ollama or auto')
  if (
    v.recording !== undefined &&
    (v.profile || v.model || (!recordings.has(v.recording) && v.recording !== 'instruct'))
  )
    throw Error(
      'Use --recording fresh4, credit4, text4, runner4, direct4, direct7, history4, history7 or instruct on its own',
    )
  if (cmd === 'gate' && v.against !== undefined) {
    if (!v.against) throw Error('Supply the original run with --against')
    v.verify = true
  }
  if ((cmd === 'compare' || cmd === 'gate') && v.suite && !v.verify && !v['fail-on-loss'])
    throw Error('Use --verify to regrade a custom suite')
  if (cmd === 'capture' && !v.out) throw Error('Choose a suite file with --out')
  if (cmd === 'export' && !v.out) throw Error('Choose a new JSONL file with --out')
  if (
    (cmd === 'fix' && (!v.file || !v.cases)) ||
    (cmd === 'mcp' && Boolean(v.file) !== Boolean(v.cases))
  )
    throw Error('Supply both --file and --cases')
  if (
    v['prior-suite'] !== undefined &&
    (!v['prior-suite'] || !(cmd === 'gate' ? v.against : v['reuse-search']))
  )
    throw Error('Supply --prior-suite with --reuse-search for evolve or --against for gate')
  if (v.resume && v['reuse-search']) throw Error('Resume without --reuse-search')
  if (v.resume && !v.out) throw Error('Use --out with --resume.')
  const candidates = cmd === 'tune' ? (v.profiles ?? 'concise,serial').split(',') : []
  if (candidates.includes('default') || new Set(candidates).size !== candidates.length)
    throw Error('Choose distinct candidates. The default is always included.')
  if (v['no-thinking'] && (candidates.includes('direct') || v.profile === 'direct')) {
    throw Error('The direct profile already requests --no-thinking. Choose just one.')
  }
  for (const name of candidates) profile(name)
  if (cmd === 'check' && v.pack && !v.task) throw Error('Choose one task from the pack with --task.')
  if (v.profile != null) profile(v.profile)
  const timeout = duration(v.timeout ?? '60s')
  return {
    cmd,
    input,
    other: rest[0],
    v,
    settings: {
      mode: cmd,
      keepEdits: v['keep-edits'],
      text: v.text,
      partialCredit: v['partial-credit'],
      reuseSearch: v['reuse-search'],
      priorSuite: v['prior-suite'],
      agent: v.agent ?? 'opencode',
      suite: v.suite ?? 'history',
      generations: integer(v.generations ?? '2', 1, 8, 'generations'),
      width: integer(v.width ?? '2', 1, 4, 'width'),
      binary: resolveBinary(v.opencode),
      model: v.model,
      resume: v.resume,
      pack: v.pack,
      full: v.full,
      budget: v.budget ? duration(v.budget) : Math.min(86400000, timeout + 120000),
      steps: integer(v.steps ?? (cmd === 'evolve' ? '6' : '5'), 2, 12, 'steps'),
      repeats: integer(v.repeats ?? '2', 1, 10, 'repeats'),
      candidates,
      noThinking: v['no-thinking'],
      timeout,
      task: v.task,
      checkProfile: v.profile,
      dir: v.out ?? join('.agent-autotune', new Date().toISOString().replace(/[:.]/g, '-')),
    },
  }
}

export async function main(args) {
  const { cmd, v, input, other, settings: cfg } = parse(args)
  const print = (data, human) => console.log(v.json ? JSON.stringify(data) : human)
  const info = (line) => {
    if (!v.json) console.error(line)
  }
  if (cmd === 'help') {
    console.log(v.version ? release : help)
    return 0
  }
  if (cmd === 'retries') {
    if (input !== undefined || v.limit !== undefined || v.model !== undefined) {
      if (['train', 'test', 'check', 'retain', 'out'].some((k) => Object.hasOwn(v, k)))
        throw Error('Inspect one log with --limit or fit a rule with --train and --test')
      const result = inspectLog({
        file: input,
        limit: v.limit === undefined ? undefined : integer(v.limit, 1, 64, 'limit'),
        model: v.model,
      })
      print(result, attemptText(result))
      return 0
    }
    const result = budgetRun({
      train: v.train,
      test: v.test,
      out: v.out,
      retain: integer(v.retain ?? '90', 1, 100, 'retain'),
    })
    print(result, budgetText(result))
    return (v.check || v.out) && !result.ok ? 2 : 0
  }
  if (cmd === 'mine') {
    const list = commits(v.project)
    print(
      list,
      list
        .map((t) => t.fix.slice(0, 10) + '  ' + t.subject + '  [' + t.files.join(', ') + ']')
        .join('\n') || 'No changed JavaScript modules in the last 40 matching commits.',
    )
    return 0
  }
  if (cmd === 'capture') {
    const packet = await captureAll(readJson(input), v.project)
    const suite = await verifySuite(packet)
    writeFileSync(v.out, JSON.stringify(packet, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
    print(
      { file: resolve(v.out), tasks: suite.tasks.length, hash: suite.hash },
      suite.search.length + ' search · ' + suite.validation.length + ' validation · ' + resolve(v.out),
    )
    return 0
  }
  if (cmd === 'export' || cmd === 'grade') {
    const jobs = selectJobs(await loadSuite(cfg.suite), v.split, v.task)
    if (cmd === 'export') {
      writeJobs(jobs, v.out)
      const file = resolve(v.out)
      print(
        { suite: jobs.suite, split: jobs.split, tasks: jobs.tasks.length, file },
        jobs.tasks.length +
          ' ' +
          jobs.split +
          (jobs.tasks.length === 1 ? ' task · ' : ' tasks · ') +
          file,
      )
      return 0
    }
    const current = await grade(jobs, readAnswers(input), v.project)
    const result =
      v.against !== undefined
        ? compareGrades(await grade(jobs, readAnswers(v.against), v.project), current)
        : current
    print(result, gradeText(result))
    return result.ok ? 0 : 2
  }
  if (cmd === 'fix' || cmd === 'mcp') {
    const opts = {
      input,
      file: v.file,
      cases: v.cases,
      project: v.project,
      binary: cfg.binary,
      host: localHost(v.host || process.env.OLLAMA_HOST || undefined),
    }
    if (cmd === 'mcp') {
      await serveMCP(opts)
      return 0
    }
    const result = await suggest(opts)
    if (result.patch && v.out) savePatch(v.out, result.patch)
    print(
      result,
      result.patch
        ? v.out
          ? 'Patch saved to ' + resolve(v.out)
          : result.patch
        : 'No patch written · ' +
            result.row.status +
            ' · public ' +
            result.row.visible.join('/') +
            ' · hidden ' +
            result.row.hidden.join('/') +
            (result.feedback ? '\n' + result.feedback : ''),
    )
    return result.patch ? 0 : 2
  }
  if (cmd === 'compare') {
    const left = readEvolution(input),
      right = readEvolution(other)
    const diff = diffRuns(left.data, right.data, v.from, v.to)
    if (v.verify || v['fail-on-loss']) {
      for (const run of [left, right]) await audit(run.data, run.dir, v.suite)
      diff.verified = true
    }
    print(diff, diffText(diff))
    return v['fail-on-loss'] && (diff.losses || diff.errors) ? 2 : 0
  }
  if (cmd === 'stress') {
    const { data, dir } = readEvolution(input)
    const proof = await audit(data, dir, v.suite)
    const result = !v.project && proof.extra ? proof.extra : await stress(data, proof, v.project)
    print(result, stressText(result))
    return !result.trials.length ? 3 : result.flagged ? 2 : 0
  }
  if (cmd === 'gate' || cmd === 'audit') {
    const { data, dir } = readEvolution(input)
    if (cmd === 'gate') {
      if (v.against) {
        const result = await confirmTransfer(
          readEvolution(v.against),
          { data, dir },
          v['prior-suite'],
          v.suite,
        )
        print(result, transferText(result))
        return result.ok ? 0 : 2
      }
      if (v.verify) await audit(data, dir, v.suite)
      const ok = data.summary.qualified && !data.recording && data.manifest.release === release
      print(
        { ok, verified: !!v.verify, summary: data.summary },
        (ok ? 'PASS' : 'HOLD') +
          ' · ' +
          (data.recording
            ? 'Recorded comparison'
            : data.manifest.release !== release
              ? 'Run from a different release'
              : data.summary.reason),
      )
      return ok ? 0 : 2
    }
    const proof = await audit(data, dir, v.suite)
    const report = v.out ? savePage(data, cfg.dir, proof, true) : null
    const { graded, checks, edits } = proof.totals
    print(
      { ...proof.totals, complete: data.complete, report },
      graded +
        ' trials · ' +
        edits +
        ' edits · ' +
        checks +
        ' cases rechecked' +
        (report ? '\nReport   ' + report : ''),
    )
    return data.complete ? 0 : 3
  }
  if (cmd === 'cache') {
    const counters = await analyzeLog(input)
    print(counters, formatCache(counters))
    return 0
  }
  if (cmd === 'validate') {
    const { tasks, hash } = await loadPack(v.pack)
    print({ tasks: tasks.length, hash }, `${tasks.length} tasks · ${hash}`)
    return 0
  }
  if (cmd === 'report' || cmd === 'demo') {
    const demo = cmd === 'demo'
    const exampleHistory =
      demo &&
      v.recording !== 'instruct' &&
      !v.profile &&
      [undefined, 'qwen3:4b-instruct', 'qwen2.5-coder:7b'].includes(v.model)
    const modern =
      !demo &&
      (recordings.has(input) ||
        readJson(input.endsWith('.json') ? input : join(input, 'report.json')).manifest?.schema ===
          'agent-autotune/evolution-1')
    if (exampleHistory || modern) {
      const { data, dir } = readEvolution(
        demo
          ? (v.recording ??
              (!v.model ? 'credit4' : v.model === 'qwen2.5-coder:7b' ? 'history7' : 'history4'))
          : input,
      )
      const proof = demo || cfg.keepEdits ? await audit(data, dir, v.suite) : null
      const others = v.all ? [] : undefined
      if (others) {
        for (const id of recordings) {
          if (id === 'credit4') continue
          const saved = readEvolution(id)
          others.push({ id, data: saved.data, proof: await audit(saved.data, saved.dir) })
        }
      }
      const out = savePage(data, cfg.dir, proof, true, others)
      if (others) {
        const included = ['credit4', ...others.map((r) => r.id)]
        print(
          { recordings: included, html: out },
          included.length + ' comparisons regraded. Open the report and pick a recording.\n' + out,
        )
        return 0
      }
      print({ ...data, html: out }, printRun(data) + '\n\nReport   ' + out)
      return 0
    }
    const model = v.model ?? (v.profile ? 'qwen3:1.7b' : 'qwen3:4b-instruct')
    if (demo && !['qwen3:1.7b', 'qwen3:4b', 'qwen3:4b-instruct'].includes(model))
      throw Error('Recordings available for qwen3:1.7b, qwen3:4b and qwen3:4b-instruct.')
    if (
      demo &&
      v.profile &&
      (model === 'qwen3:4b-instruct' ||
        !['direct', 'rewrite', 'concise'].includes(v.profile) ||
        (model === 'qwen3:4b' && v.profile !== 'concise'))
    )
      throw Error('Omit --profile for the main recording. Use direct or rewrite on qwen3:1.7b.')
    const example = model.replace(':', '-')
    const suffix = demo && ['direct', 'rewrite'].includes(v.profile) ? '-' + v.profile : ''
    const path = demo
      ? new URL(`../recordings/${example}${suffix}.json`, import.meta.url)
      : input.endsWith('.json')
        ? input
        : join(input, 'report.json')
    const data = readRecord(path)
    if (demo) data.recording = true
    mkdirSync(cfg.dir, { recursive: true })
    const out = join(cfg.dir, 'report.html')
    writeFileSync(out, html(data), { flag: 'wx' })
    print({ ...data, html: resolve(out) }, terminal(data) + '\n\nReport   ' + resolve(out))
    return 0
  }
  if (cmd === 'apply' || cmd === 'undo') {
    const project = v.project ?? '.'
    const record =
      cmd === 'apply' ? readRecord(input.endsWith('.json') ? input : join(input, 'report.json')) : null
    if (record && v.write) {
      apply(record, project, false)
      const m = record.manifest
      const current = await inventory(
        localHost(v.host || process.env.OLLAMA_HOST || undefined),
        m.model.name,
      )
      if (
        current.digest !== m.model.digest ||
        current.server !== m.model.server ||
        version(cfg.binary) !== m.opencode
      ) {
        throw Error('Model or client version changed. Run a new comparison before writing.')
      }
    }
    const result = record ? apply(record, project, v.write) : undo(project, v.write)
    print(
      result,
      [result.action + '  ' + result.file, result.content, !v.write ? 'Add --write to confirm.' : '']
        .filter(Boolean)
        .join('\n'),
    )
    return 0
  }
  const host = cmd === 'canary' ? null : localHost(v.host || process.env.OLLAMA_HOST || undefined)
  if (cmd === 'doctor') {
    const details = { host, node: process.version, issues: [] }
    try {
      details.opencode = version(cfg.binary)
    } catch (err) {
      details.issues.push(err.message)
    }
    try {
      Object.assign(details, await inventory(host))
      if (!details.models.length)
        details.issues.push('No local models found. Pull a tool-capable model in Ollama.')
    } catch (err) {
      details.issues.push(err.message)
    }
    print(
      details,
      [
        `Node      ${details.node}`,
        `OpenCode  ${details.opencode ?? 'unavailable'}`,
        `Ollama    ${details.server ?? 'unavailable'}   ${host}`,
        ...(details.models ?? []).map((m) => `  ${m.name}   ${m.quant}   ${m.digest.slice(0, 12)}`),
        ...details.issues,
        ...(!details.issues.length
          ? [`\nNext   agent-autotune check --model ${details.models[0].name}`]
          : []),
      ].join('\n'),
    )
    return details.issues.length ? 1 : 0
  }
  const controller = new AbortController()
  const interrupt = () => controller.abort()
  process.once('SIGINT', interrupt)
  process.once('SIGTERM', interrupt)
  try {
    if (cmd === 'evolve') {
      const data = await evolve({ ...cfg, host, signal: controller.signal, progress: info })
      const proof = cfg.keepEdits ? await audit(data, cfg.dir, cfg.suite) : null
      const out = savePage(data, cfg.dir, proof)
      print({ ...data, html: out }, printRun(data) + '\n\nReport   ' + out)
      return data.complete ? 0 : 3
    }
    if (cmd === 'canary') {
      const opencode = version(cfg.binary)
      const checks = []
      info(`OpenCode ${opencode} · scripted loopback provider · no model`)
      for (const kind of ['edit', 'parallel', 'compaction']) {
        if (controller.signal.aborted) return 130
        const result = await canary({
          binary: cfg.binary,
          kind,
          timeout: cfg.timeout,
          signal: controller.signal,
        })
        checks.push(result)
        info(
          `${kind.padEnd(14)}${result.status.padEnd(16)}${seconds(result.ms)}   ${result.tools.map((t) => t.tool + (t.ok ? '' : '!')).join(' → ')}`,
        )
      }
      if (v.json) print({ opencode, scripted: true, checks })
      return checks.every((c) => c.status === 'pass') ? 0 : 2
    }
    if (cmd === 'probe') {
      const model = await inventory(host, cfg.model)
      const probes = []
      for (const count of [1, 2]) {
        probes.push(
          await direct({
            host,
            model: model.name,
            count,
            timeout: cfg.timeout,
            signal: controller.signal,
          }),
        )
      }
      print(
        { model, probes },
        probes
          .map(
            (p) =>
              `${p.requested} lookup(s)   ${p.status}   Result consumed: ${p.consumed ? 'yes' : 'no'}`,
          )
          .join('\n'),
      )
      return probes.every((p) => p.consumed) ? 0 : 2
    }
    if (!v.resume && existsSync(join(cfg.dir, 'report.html')))
      throw Error('A report already exists here. Choose another --out.')
    info(`Run   ${cfg.dir}`)
    const data = await experiment({
      ...cfg,
      host,
      signal: controller.signal,
      progress(event) {
        if (event.warmup) info(`Warming up ${event.warmup}`)
        if (event.candidate) info(`\nValidation   default vs ${event.candidate}`)
        if (event.job)
          info(
            `[${event.index}/${event.total}] ${event.job.task.id} · ${event.job.name} · round ${event.job.round}`,
          )
        if (event.row) info(`  ${event.row.status}   ${seconds(event.row.ms)}`)
      },
    })
    emit(data, cfg.dir)
    const out = resolve(cfg.dir, 'report.html')
    print({ ...data, html: out }, '\n' + terminal(data) + '\n\nReport   ' + out)
    if (controller.signal.aborted) return 130
    if (data.stopReason === 'search-timeouts') {
      info(
        'Every search trial timed out. Start a new run with a longer --timeout, or use --resume --full.',
      )
      return 3
    }
    if (!data.summary.complete) {
      info(
        cmd === 'tune'
          ? 'Budget reached. Resume with --resume and the same --out.'
          : 'Check budget reached.',
      )
      return 3
    }
    if (cmd === 'check' && data.rows[0].status !== 'pass') {
      info(`Compare the direct endpoint with agent-autotune probe --model ${v.model}`)
      return 2
    }
    return 0
  } finally {
    process.removeListener('SIGINT', interrupt)
    process.removeListener('SIGTERM', interrupt)
  }
}
