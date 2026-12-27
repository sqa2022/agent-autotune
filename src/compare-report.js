import { builtinSuite } from './history.js'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, cost } from './policy.js'
import { failures, failureStage, pairs } from './comparison.js'
import { verifyEvolution } from './evolution.js'
import { unified } from './repair.js'
import { save } from './experiment.js'

const esc = (x) =>
  String(x)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
const count = (n) => (n == null ? '—' : n.toLocaleString('en-US'))
const time = (n) => (n == null ? '—' : (n / 1000).toFixed(1) + ' s')
const score = (s) => s.pass + ' / ' + s.n
const signed = (n) => (n > 0 ? '+' : '') + n
const title = ({ summary: s, recording }) =>
  !s.complete
    ? 'Resume this run'
    : s.qualified
      ? recording
        ? 'Passed the local gate'
        : 'Ready for a local trial'
      : 'Keep the default'
const reason = (d) =>
  !d.complete
    ? 'Use the original command with --resume and the same output directory.'
    : d.summary.reason
const retest = (d) => d.selected?.mode === 'default'
const client = (m) =>
  m.agent === 'auto'
    ? 'OpenCode ' + m.client + ' / Ollama ' + m.model.server
    : m.agent === 'opencode'
      ? 'OpenCode ' + m.client
      : 'Ollama ' + m.model.server
const lead = (d) => {
  const x = d.summary.experiment
  if (retest(d))
    return 'Two runs of the default disagreed on ' + (x.wins + x.losses) + ' of ' + x.paired + ' pairs.'
  return x.wins + ' gained, ' + x.losses + ' lost against the default in ' + x.paired + ' pairs.'
}
const armLabels = (d) => ['Default', 'Manual', retest(d) ? 'Retest' : 'Learned']
function editorName(policy) {
  const names = {
    code: 'a full file in a JavaScript code block',
    block: 'a literal search and replace block',
    exact: 'an exact text replacement',
    file: 'the full file as a JSON string',
    range: 'a line range',
    concise: 'shorter instructions',
  }
  if (policy.mode === 'cascade') return policy.actions.map(editorName).join(' → ')
  if (policy.mode === 'route') return describe(policy)
  const name = names[policy.mode] ?? describe({ mode: policy.mode })
  return name + (policy.hints?.length ? ' (' + policy.hints.join(', ') + ')' : '')
}
const method = (d) => {
  const desc =
    d.manifest.agent === 'ollama'
      ? 'The default rewrites the file. Manual replaces an exact substring.'
      : d.manifest.agent === 'auto'
        ? 'The default uses OpenCode Build. Manual sends a literal replacement directly to Ollama.'
        : 'The default uses the Build prompt. Manual asks for a minimal edit and a test run.'
  return (
    desc +
    ' ' +
    (retest(d)
      ? 'Retest repeats the default.'
      : d.selected
        ? 'Search chose ' + editorName(d.selected) + '.'
        : 'Selection pending.')
  )
}
const armNames = ['baseline', 'manual', 'learned']
const stats = (d) =>
  armNames.map((arm) => {
    const r = d.rows.filter((t) => t.arm === arm)
    return { ...cost(r), n: r.length }
  })
export function finding(d) {
  if (!d.complete) return ''
  const defaults = d.rows.filter((r) => r.arm === 'baseline')
  const x = d.summary.experiment,
    y = d.summary.reference
  const allSilent =
    defaults.length &&
    defaults.every(
      (r) =>
        r.status === 'no-call' &&
        r.turns.some((t) => t.tools.length) &&
        !r.turns.some((t) => t.calls.length),
    )
  if (allSilent)
    return (
      'The default received tool definitions on every attempt but returned no calls. Check the model directly with agent-autotune probe --model ' +
      d.manifest.model.name +
      '.'
    )
  if (!retest(d) && x.wins > x.losses) {
    if (y.wins === y.losses)
      return 'The selected setup tied the manual control at ' + score(y.challenger) + '.'
    const n = y.wins - y.losses
    return (
      'Against the manual control, the policy gained ' +
      y.wins +
      ' and lost ' +
      y.losses +
      ' attempts (' +
      signed(n) +
      ' net).'
    )
  }
  const bad = defaults.filter((r) => failureStage(r) === 'Text mismatch')
  if (bad.length >= defaults.length / 2 && bad.length)
    return (
      'In ' +
      bad.length +
      ' of ' +
      defaults.length +
      ' default attempts the editor could not match the requested text. Try numbered lines with --agent auto.'
    )
  const partial = d.rows.filter((r) => r.split === 'validation' && failureStage(r) === 'Hidden test')
  if (partial.length)
    return (
      partial.length +
      ' edits passed the public examples and missed hidden cases. Review those patches before changing the prompt.'
    )
  return ''
}
export function printRun(d) {
  const labels = armLabels(d)
  const s = d.summary
  const m = d.manifest
  const lines = [
    (d.recording ? 'Recording  ' : '') + m.model.name + '   ' + client(m),
    (m.reusedSearch ? 'Reused     ' : 'Search     ') +
      s.search.n +
      ' trials, ' +
      time(s.search.ms) +
      '   ' +
      (s.choice ?? 'pending'),
    '',
    'Validation    Solved       Time         Tokens',
  ]
  for (const [i, row] of stats(d).entries())
    lines.push(
      labels[i].padEnd(14) + score(row).padEnd(13) + time(row.ms).padEnd(13) + count(row.tokens),
    )
  if (s.complete) lines.push(lead(d))
  for (const [i, arm] of armNames.entries()) {
    const top = failures(d.rows.filter((r) => r.arm === arm))[0]
    if (top)
      lines.push(labels[i].padEnd(14) + top.stage + ' · ' + top.n + (top.n === 1 ? ' miss' : ' misses'))
  }
  lines.push('', method(d), title(d), reason(d))
  if (finding(d)) lines.push(finding(d))
  return lines.join('\n')
}
const mark = (r) =>
  !r
    ? '<span class="tile">·</span>'
    : `<span class="tile ${r.status === 'pass' ? 'ok' : r.status === 'timeout' ? 'late' : 'miss'}" aria-label="${esc(r.status)}" title="${esc(r.status)}">${r.status === 'pass' ? '✓' : r.status === 'timeout' ? 'T' : '×'}</span>`
const formatP = (sign) => (sign.p == null ? '—' : sign.p.toPrecision(3))
function extraTests(proof) {
  const x = proof?.extra
  if (!x?.trials.length) return ''
  const regressions = [
    ...new Map(x.trials.filter((t) => t.failed).map((t) => [t.id + '/' + t.sourceHash, t])).values(),
  ]
  return `<section id="regressions"><h2>Extra regression checks</h2>
 <p>${x.flagged} of ${x.trials.length} passing attempts failed on new inputs where the old and fixed revisions agree. The original scores above are unchanged.</p>
 <p>${x.checks} checks on ${x.uniqueEdits} distinct validation edits. Each repeated edit was checked once.</p>
 ${regressions
   .map((t) => {
     const { args, expected, actual } = t.witness
     return `<details class="step"><summary><span>${esc(t.id)}</span><b>${t.failed} of ${t.total} failed</b><span>${esc(t.sourceHash.slice(0, 10))}</span></summary>
   <pre>Input     ${esc(JSON.stringify(args))}\nExpected  ${esc(JSON.stringify(expected))}\nReceived  ${esc(actual.failure ?? JSON.stringify(actual.value))}</pre></details>`
   })
   .join('')}</section>`
}
function diff(r, proof) {
  const source = proof?.changes.get(r.sourceHash)
  const task = proof?.tasks.get(r.id)
  if (!source || !task) return ''
  const extra = proof.extra?.trials.find((t) => t.sourceHash === r.sourceHash && t.id === r.id)
  const prefix =
    r.status === 'pass' && extra?.failed
      ? `<p><strong>Regression on ${extra.failed} extra inputs</strong></p>`
      : ''
  const patch = unified(task.path, task.source, source)
  return `${prefix}<details class="patch"><summary>Show patch</summary><pre>${patch
    .split('\n')
    .map(
      (s) =>
        `<span class="${s.startsWith('+') ? 'added' : s.startsWith('-') ? 'removed' : ''}">${esc(s)}</span>`,
    )
    .join('')}</pre></details>`
}
function trace(r, proof) {
  if (!r) return '<p>Pending</p>'
  return `<strong>${esc(r.status)}</strong><p>${time(r.ms)} · ${count(r.tokens)} tokens</p>
 <p>Tests &nbsp; ${r.visible.join('/')} public &nbsp; ${r.hidden.join('/')} hidden</p>
 <p>${r.edited ? 'File changed' : 'File unchanged'}${r.failure ? ' · ' + esc(r.failure) : ''}</p>
 <p class="calls">${r.tools.map((t) => esc(t.tool) + (t.ok ? '' : ' (' + esc(t.cause ?? 'error') + ')')).join(' → ') || 'No tool executed'}</p>
 ${diff(r, proof)}
 <details class="turns"><summary>${r.turns.length} model turns</summary><ol>${r.turns.map((t) => `<li>${t.format ? esc(t.format) + ' → ' + esc(t.outcome ?? t.finish) : esc(t.received.join(', ') || '—') + ' → ' + esc(t.calls.join(', ') || t.finish || '—')}<br>${count(t.tokens)} tokens · ${time(t.requestMs)}</li>`).join('')}</ol></details>`
}
function taskView(id, group, proof, labels) {
  const rounds = [...Map.groupBy(group, (r) => r.round).entries()].map(([round, rows]) => ({
    round,
    trials: armNames.map((k) => rows.find((r) => r.arm === k)),
  }))
  const delta = rounds.reduce(
    (n, { trials: [a, , b] }) =>
      n + (a && b ? Number(b.status === 'pass') - Number(a.status === 'pass') : 0),
    0,
  )
  const gained = rounds.some(
    ({ trials: [a, , b] }) => a && b && a.status !== 'pass' && b.status === 'pass',
  )
  const lost = rounds.some(
    ({ trials: [a, , b] }) => a && b && a.status === 'pass' && b.status !== 'pass',
  )
  const task = proof?.tasks.get(id)
  return `<details class="job" data-failures="${esc([...new Set(group.map(failureStage).filter(Boolean))].join('|'))}" data-gained="${gained}" data-lost="${lost}" data-missed="${group.some((r) => r.arm === 'learned' && r.status !== 'pass')}">
 <summary class="grid row"><b>${esc(id)}</b>${armNames.map((_, i) => `<span>${rounds.map((r) => mark(r.trials[i])).join('')}</span>`).join('')}<b>${signed(delta)}</b></summary>
 ${task ? `<p class="issue">${esc(task.issue)}</p>` : ''}
 ${rounds.map(({ round, trials }) => `<section class="round"><h3>Round ${round}</h3><div class="triple">${trials.map((r, i) => `<article><h4>${labels[i]}${r && i === 2 && r.strategy !== 'default' ? ' / ' + esc(r.strategy) : ''}</h4>${trace(r, proof)}</article>`).join('')}</div></section>`).join('')}</details>`
}
function outcome(d) {
  const x = d.summary.experiment
  if (!d.complete) return d.rows.length + ' trials saved'
  if (retest(d)) return 'No policy change'
  if (x.wins === x.losses) return 'No net change'
  const diff = x.wins - x.losses
  return (
    Math.abs(diff) +
    (diff > 0 ? ' more' : ' fewer') +
    ' passing ' +
    (Math.abs(diff) === 1 ? 'trial' : 'trials')
  )
}
function breakdown(d) {
  const labels = armLabels(d)
  const rows = d.rows.filter((r) => r.split === 'validation')
  const all = failures(rows)
  const perArm = armNames.map((arm) => failures(rows.filter((r) => r.arm === arm)))
  if (!all.length) return ''
  return `<section><h2>Where attempts failed</h2>
 ${finding(d) ? `<p>${esc(finding(d))}</p>` : ''}<p>Each miss counts once. Select a row to see the affected tasks across all three setups.</p>
 <table class="breakdown"><thead><tr><th>Result</th>${labels.map((label) => `<th>${label}</th>`).join('')}<th>Time</th></tr></thead>
 <tbody>${all.map(({ stage, ms }) => `<tr><th><button data-stage="${esc(stage)}">${esc(stage)}</button></th>${perArm.map((group, i) => `<td data-label="${labels[i]}">${group.find((g) => g.stage === stage)?.n ?? 0}</td>`).join('')}<td>${time(ms)}</td></tr>`).join('')}</tbody></table></section>`
}
function runCost(d) {
  const labels = armLabels(d)
  const s = d.summary
  const display = stats(d)
  return `<div class="scores">${display.map((r, i) => `<div class="measure"><b>${labels[i]}</b><div class="meter" aria-hidden="true"><i style="width:${(100 * r.pass) / Math.max(1, r.n)}%"></i></div><strong>${score(r)}</strong></div>`).join('')}</div>
 <p class="setup">${esc(method(d))}</p><div class="overflow"><table class="usage"><thead><tr><th>Setup</th><th>Timeouts</th><th>Time</th><th>Tokens</th><th>Time / pass</th><th>Tokens / pass</th></tr></thead>
 <tbody>${display.map((r, i) => `<tr><th>${labels[i]}</th><td>${r.timeouts}</td><td>${time(r.ms)}</td><td>${count(r.tokens)}</td><td>${time(r.pass ? r.ms / r.pass : null)}</td><td>${count(r.pass && r.tokens ? Math.round(r.tokens / r.pass) : null)}</td></tr>`).join('')}</tbody></table></div>
 <p class="note">Cost per pass includes failed trials. ${d.manifest.reusedSearch ? 'The original ' + s.search.n + ' search attempts were regraded and reused. Their original cost was ' + time(s.search.ms) + '.' : 'Search took ' + time(s.search.ms) + ' across ' + s.search.n + ' attempts.'} A dash indicates incomplete usage or an undefined rate.</p>`
}
function learner(d, proof) {
  const entries = d.lineage ?? []
  return `<section><h2>How the policy was selected</h2>
 <p>${esc(d.summary.choice ?? 'Search in progress')} · ${d.manifest.search.length} search tasks</p>
 ${entries[0]?.partial != null ? '<p>No policy solved a search task. Each changed file earned the fraction of tests it passed. Unchanged files, broken modules and timed out attempts earned zero. Validation still requires every test.</p>' : ''}
 ${entries
   .map((entry) => {
     const rows = d.rows.filter((r) => r.arm === 'search' && r.policy === entry.id)
     const e = entry.evidence
     return `<details class="step"><summary><span>Round ${entry.generation}</span><b>${esc(describe(entry.policy))}</b><span>${entry.partial != null ? (100 * entry.partial).toFixed(1) + '% credit' : entry.cost.pass + '/' + rows.length + ' passed'} · ${time(entry.cost.ms)}</span></summary>
 <p>${esc(entry.why)}.</p>
 ${e ? `<p>Parent · ${esc(describe(entries.find((t) => t.id === entry.parent).policy))}. Across ${e.n} trials, ${e.denied} had denied reads, ${e.mismatch} failed edits, ${e.broken} broken modules and ${e.regression} hidden failures after public passes. Counts can overlap.</p>` : ''}
 ${rows.map((r) => `<details class="trial"><summary>${esc(r.id)} · ${esc(r.status)}</summary>${trace(r, proof)}</details>`).join('')}</details>`
   })
   .join('')}
 <details class="step"><summary>Selected policy</summary><pre>${esc(JSON.stringify(d.selected ?? {}, null, 2))}</pre></details>
 </section>`
}
const asset = (name) => readFileSync(new URL('./' + name, import.meta.url), 'utf8')
function retestLink(other, id) {
  if (!other) return ''
  const x = other.summary.experiment
  const label = id === 'fresh4' ? 'New repositories' : 'Initial comparison'
  const result = score(x.baseline) + ' → ' + score(x.challenger)
  return `<p class="follow"><b>Same editor · ${label}</b> <button data-other="${id}">${result} ↗</button></p>`
}
function content(data, proof, other, id) {
  const d = verifyEvolution(data)
  const { manifest: m, summary: s } = d
  const labels = armLabels(d)
  const x = s.experiment
  const groups = Map.groupBy(
    d.rows.filter((r) => r.split === 'validation'),
    (r) => r.id,
  )
  return ` <div class="hero"><div><p>${esc(m.model.name)} · ${esc(m.model.quant)} · ${esc(client(m))}</p><h1>${outcome(d)}</h1>
 <p>${esc(lead(d))}</p></div><aside><h2>${title(d)}</h2><p>${esc(reason(d))}</p></aside></div>
 ${proof?.extra?.flagged ? `<p class="warning"><b>${proof.extra.flagged} of ${proof.extra.trials.length} passing attempts failed extra checks.</b> <a href="#regressions">Inspect the failing inputs</a></p>` : ''}
 ${retestLink(other, id)}
 ${
   !retest(d) && x.losses
     ? `<p class="warning"><b>Lost passes</b> ${pairs(d.rows)
         .filter((p) => p.outcome === 'lost')
         .map((p) => esc(p.id) + ' (round ' + p.round + ')')
         .join(', ')}</p>`
     : ''
 }
 ${runCost(d)}
 <section id="validation"><div class="bar"><h2>Validation</h2><div role="group" aria-label="Filter tasks">${['All', 'Gained', 'Lost', 'Missed'].map((label, i) => `<button type="button" aria-pressed="${!i}" data-filter="${label.toLowerCase()}">${label}</button>`).join('')}</div></div>
 <p>Open a task to compare attempts. Net is the change from Default to ${labels[2]}.</p>
 <p id="filter-result" role="status" hidden></p><div class="grid key"><b>Task</b><b>Default</b><b>Manual</b><b>${labels[2]}</b><b>Net</b></div>
 ${[...groups].map(([id, group]) => taskView(id, group, proof, labels)).join('')}
 <p id="empty" ${groups.size ? 'hidden' : ''}>No tasks match.</p><p class="note">✓ Passed &nbsp; × Failed &nbsp; T Timed out &nbsp; · Pending</p>
 </section>
 ${extraTests(proof)}${breakdown(d)}<section><h2>Paired results</h2>
 <p>Each family gets one vote based on the net change across rounds. The two-sided sign test excludes ties.</p>
 <div class="overflow"><table class="paired"><thead><tr><th>${labels[2]} vs.</th><th>Pairs won / lost</th><th>Families up / down / tied</th><th>p</th></tr></thead><tbody>
 ${[x, s.reference].map((c, i) => `<tr><th>${labels[i]}</th><td>${c.wins} / ${c.losses}</td><td>${c.sign.positive} / ${c.sign.negative} / ${c.sign.tied}</td><td>${s.complete ? formatP(c.sign) : '—'}</td></tr>`).join('')}
 </tbody></table></div></section>
 ${learner(d, proof)}
 <section><h2>Run details</h2>
 <dl>${Object.entries({
   Policy: s.choice ?? 'Pending',
   Validation: m.validation.length + ' tasks × ' + m.repeats + ' rounds × 3 setups',
   Limits: m.timeout / 1000 + ' seconds · ' + m.steps + ' steps',
   Runtime: m.platform + ' · Node ' + m.node + ' · Ollama ' + m.model.server,
   'Model digest': m.model.digest,
   Suite: m.suite,
   ...(m.reusedSearch && { 'Reused search': m.reusedSearch }),
   ...(m.priorSuite && { 'Prior suite': m.priorSuite }),
   'Offline grading': proof
     ? proof.totals.checks + ' cases rechecked across ' + proof.totals.graded + ' trials'
     : 'Recorded counts only',
 })
   .map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`)
   .join('')}</dl></section>
 <footer>Agent Autotune · ${d.rows.length} trials</footer>`
}
const recordingNames = {
  credit4: '4B · Partial credit',
  fresh4: '4B · New repositories',
  direct4: '4B · Structured edits',
  direct7: '7B · Structured edits',
  history4: '4B · OpenCode',
  history7: '7B · OpenCode',
  runner4: '4B · Runner selection',
  text4: '4B · Text formats',
}

export function page(data, proof, others) {
  const d = verifyEvolution(data),
    m = d.manifest
  const picker = others
    ? `<label class="picker">Recording<select id="recording">${Object.entries(recordingNames)
        .map(([id, label]) => `<option value="${id}">${esc(label)} (${id})</option>`)
        .join('')}</select></label>`
    : ''
  const follow = others?.find((r) => r.id === 'fresh4')?.data
  const templates = others
    ? others
        .map(
          ({ id, data, proof }) =>
            `<template id="run-${esc(id)}">${content(data, proof, id === 'fresh4' ? d : null, 'credit4')}</template>`,
        )
        .join('')
    : ''
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
 <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
 <title>${others ? 'Recorded runs' : esc(m.model.name)} · Agent Autotune</title><style>${asset('compare.css')}</style></head>
 <body><main>
 <header><b><svg width="32" height="30" viewBox="0 0 32 30" fill="none" stroke="currentColor" stroke-width="3" aria-hidden="true"><path d="M0 6H32M0 15H32M0 24H32M8 1V11M24 10V20M13 19V29"/></svg> Agent Autotune</b>${picker || `<span>${d.recording ? 'Recorded comparison' : 'Local comparison'} · v${esc(m.release)}</span>`}</header>
<div id="current">${content(data, proof, follow, 'fresh4')}</div>
 ${proof && builtinSuite(m.suite) ? `<details class="credits"><summary>Source licenses</summary><pre>${esc(asset('../examples/NOTICES.md'))}</pre></details>` : ''}
 </main>${templates}<script>${asset('compare-filter.js')}</script></body></html>`
}
export function savePage(d, dir, proof, exclusive = false, others) {
  mkdirSync(dir, { recursive: true })
  const dest = resolve(join(dir, 'report.html'))
  const result = page(d, proof, others)
  if (exclusive) writeFileSync(dest, result, { flag: 'wx' })
  else save(dest, result)
  return dest
}
