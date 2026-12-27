import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { save } from './experiment.js'
import { diff } from './profiles.js'
import { paired, stats } from './scoring.js'
import { verifyRecord } from './records.js'
import { diagnosis } from './diagnosis.js'
import { transferHash } from './pack.js'

export const seconds = (n) => (n == null ? '—' : (n / 1000).toFixed(1) + 's')
export const number = (n) => (n == null ? '—' : n.toLocaleString('en-US'))
export const score = (s) => `${s.ok}/${s.n}`
const escape = (value) =>
  String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
const e = escape

export function verdict(data) {
  if (data.manifest.mode === 'check') {
    if (!data.rows.length) return 'Check incomplete'
    return data.rows[0].status === 'pass' ? 'Check passed' : 'Check failed'
  }
  if (!data.summary.complete) return 'Run incomplete'
  if (!data.summary.recommend) return 'Keep the default'
  return `Try ${data.summary.candidate}`
}

export function terminal(data) {
  const { summary: s, manifest: m, rows } = data
  const lines = [
    `${data.recording ? 'Recording · ' : ''}${m.model.name}   ${m.model.quant}   OpenCode ${m.opencode}   Ollama ${m.model.server}`,
  ]
  if (m.noThinking) lines.push('All profiles requested reasoning_effort=none.')
  if (m.mode === 'check') {
    const r = rows[0]
    if (r)
      lines.push(
        `${r.id}   ${r.status}   ${seconds(r.ms)}   ${number(r.tokens)} tokens`,
        `Tools   ${r.client.tools.map((t) => t.tool + (t.ok ? '' : '!')).join(' → ') || 'none'}`,
        `Public tests   ${r.visible.join('/')}     Hidden tests   ${r.hidden.join('/')}`,
        ...(r.testFailure ? [`Test failure   ${r.testFailure}`] : []),
        ...('tokenReturned' in r ? [`Value returned to model   ${r.tokenReturned ? 'yes' : 'no'}`] : []),
      )
  } else if (s.candidate && (s.baseline.n || s.trial.n)) {
    lines.push('', 'Validation     Passed    Time       Tokens      Time/pass')
    for (const [name, a] of [
      ['default', s.baseline],
      [s.candidate, s.trial],
    ]) {
      lines.push(
        name.padEnd(15) +
          score(a).padEnd(10) +
          seconds(a.ms).padEnd(11) +
          number(a.tokens).padEnd(12) +
          seconds(a.msPerPass),
      )
    }
    lines.push(
      `${s.wins} recovered   ${s.losses} lost   ${s.search.n} search runs (${seconds(s.search.ms)})`,
    )
  }
  lines.push('', verdict(data))
  if (m.mode !== 'check') lines.push(s.reason)
  const { hint } = diagnosis(rows)
  if (hint) lines.push(hint)
  return lines.join('\n')
}

const kv = (k, v) => `<div><dt>${e(k)}</dt><dd>${e(v)}</dd></div>`
const signal = (ok) => (ok ? 'Yes' : 'No')
const toolList = (tools) => (tools.length ? tools.map((t) => e(t)).join(' · ') : '—')
function marker(r) {
  if (!r) return '—'
  const [kind, label] =
    r.status === 'pass' ? ['pass', '✓'] : r.status === 'timeout' ? ['timed', 'T'] : ['miss', '×']
  return `<span class="mark ${kind}" title="${e(r.status)}">${label}<span class="sr">${e(r.status)}</span></span>`
}

function detail(r, label) {
  if (!r) return '<p>Pending</p>'
  const tools = r.client.tools.map((t) => t.tool + (t.ok ? '' : ' (' + (t.cause || 'failed') + ')'))
  const timing =
    r.providerMs == null
      ? ''
      : `<p>Provider requests &nbsp; ${seconds(r.providerMs)} &nbsp; · &nbsp; Other work &nbsp; ${seconds(Math.max(0, r.ms - r.providerMs))}</p>`
  return `<article><h4>${e(label)} · ${e(r.status)}</h4>
    <p>${seconds(r.ms)} &nbsp; ${number(r.tokens)} tokens &nbsp; Tests ${e(r.visible.join('/'))} public, ${e(r.hidden.join('/'))} hidden</p>
    ${r.testFailure ? `<p>Test failure &nbsp; ${e(r.testFailure)}</p>` : ''}
    ${timing}<p>OpenCode &nbsp; ${toolList(tools)}</p>
    <table class="trace"><thead><tr><th>Turn</th><th>Results in</th><th>Calls out</th><th>Finish</th></tr></thead>
    <tbody>${r.turns.map((t, i) => `<tr><td>${i + 1}</td><td>${toolList(t.received)}</td><td>${toolList(t.calls)}</td><td>${e(t.finish ?? '—')}</td></tr>`).join('')}</tbody></table>
    <p class="sub">Setting observed &nbsp; ${signal(r.applied)} &nbsp; File changed &nbsp; ${signal(r.edited)}${r.errors.length ? ' · ' + toolList(r.errors) : ''}</p></article>`
}

function metrics(label, s) {
  return `<tr><th>${e(label)}</th><td><b>${score(s)}</b></td><td>${s.timeouts}</td>
    <td>${seconds(s.ms)}</td><td>${number(s.tokens)}</td><td>${seconds(s.msPerPass)}</td><td>${number(s.tokensPerPass)}</td></tr>`
}
const metricHead = `<thead><tr><th>Profile</th><th>Passed</th><th>Timeouts</th><th>Time</th><th>Tokens</th><th>Time / pass</th><th>Tokens / pass</th></tr></thead>`

function bar(label, stat, n) {
  const cells = Array.from({ length: n }, (_, i) =>
    i < stat.ok ? 'filled' : i < stat.n - stat.timeouts ? 'failed' : i < stat.n ? 'timed' : '',
  )
  return `<div class="bar"><span>${e(label)}</span><div class="cells" aria-hidden="true">${cells.map((c) => `<i class="${c}"></i>`).join('')}</div><strong>${score(stat)}</strong></div>`
}

function observations(rows) {
  const { items, n, hint } = diagnosis(rows)
  if (!items.length) return ''
  return `<section><h2>What happened</h2><p>${e(hint)}</p>
    <dl class="observations">${items.map(([count, label]) => kv(label, count + ' / ' + n)).join('')}</dl>
    <p class="sub">Counts can overlap. Each row counts trials, not individual calls.</p></section>`
}

function validation({ summary: s, rows }) {
  if (!s.candidate || (!s.baseline.n && !s.trial.n)) return ''
  const pairs = paired(rows, s.candidate)
  const tasks = Map.groupBy(pairs, (p) => p.id)
  const changed = pairs.filter((p) => p.result === 'win' || p.result === 'loss').length
  return `<section>
    <h2>Validation</h2>
    <div class="chart">${bar('default', s.baseline, s.expected)}${bar(s.candidate, s.trial, s.expected)}</div>
    <div class="scroll"><table>${metricHead}<tbody>${metrics('default', s.baseline)}${metrics(s.candidate, s.trial)}</tbody></table></div>
    <p class="sub">Solid bars show passes. Stripes mark timeouts. Totals include failed trials. A dash marks missing usage or a rate with no passes.</p>
    </section>
    ${observations(rows)}
    <section><div class="line"><h2>Task pairs</h2><div class="filter" role="group" aria-label="Filter pairs">
      <button aria-pressed="true" data-filter="all">All ${pairs.length}</button>
      <button aria-pressed="false" data-filter="change">Changed ${changed}</button>
      <button aria-pressed="false" data-filter="failure">Any failure</button></div></div>
    <p>${s.wins} recovered, ${s.losses} lost. Open a task to inspect each round.</p>
    <p class="sub">✓ Passed &nbsp; × Failed &nbsp; T Timed out</p>
    <div class="task key"><b>Task</b><b>default</b><b>${e(s.candidate)}</b><b>Net</b></div>
    ${[...tasks.entries()]
      .map(([id, group]) => {
        const delta = group.reduce((sum, p) => sum + (p.result === 'win') - (p.result === 'loss'), 0)
        return `<details class="group"><summary class="task"><b>${e(id)}</b>
        <span>${group.map((p) => marker(p.a)).join('')}</span>
        <span>${group.map((p) => marker(p.b)).join('')}</span>
        <strong>${delta > 0 ? '+' : ''}${delta}</strong></summary>
        ${group
          .map(
            (p) => `<div class="round" data-result="${p.result}"><h3>Round ${p.round} · ${p.result}</h3>
          <div class="pair">${detail(p.a, 'default')}${detail(p.b, s.candidate)}</div></div>`,
          )
          .join('')}
        </details>`
      })
      .join('')}<p id="empty" hidden>No pairs match this filter.</p>
    </section>`
}

export function html(input) {
  const data = verifyRecord(input)
  const { manifest: m, rows, summary: s } = data
  const tune = m.mode === 'tune'
  const css = readFileSync(new URL('./report.css', import.meta.url), 'utf8')
  const script = readFileSync(new URL('./filters.js', import.meta.url), 'utf8')
  const source = data.recording ? 'Recorded run' : tune ? 'Local run' : 'Tool check'
  const model = e(m.model.name)
  const results = rows.filter((r) => r.split === 'search')
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>${model} · Agent Autotune</title><style>${css}</style></head>
<body><main>
<header><span class="brand"><svg width="33" height="33" viewBox="0 0 32 32" aria-hidden="true"><path d="M1 7H31M1 16H31M1 25H31" stroke="currentColor" stroke-width="2"/><path d="M9 3V11M22 12V20M13 21V29" stroke="currentColor" stroke-width="5"/></svg>Agent Autotune</span>
<span>${source} &nbsp; / &nbsp; ${e(m.created.slice(0, 10))}</span></header>
<div class="intro"><h1>${model}</h1><p>${e(m.model.quant)} &nbsp; · &nbsp; OpenCode&nbsp;${e(m.opencode)} &nbsp; · &nbsp; Ollama&nbsp;${e(m.model.server)}</p>${m.noThinking ? '<p>All profiles requested reasoning_effort=none.</p>' : ''}</div>
<div class="decision"><h2>${e(verdict(data))}</h2><div>${e(tune ? s.reason : (rows[0]?.status ?? 'Budget expired before the check completed.'))}</div></div>
${tune ? validation(data) : rows.map((r) => `<section><h2>Tool round trip</h2>${'tokenReturned' in r ? '<p>Fresh value returned to the model &nbsp; ' + signal(r.tokenReturned) + '</p>' : ''}${detail(r, r.id + ' / ' + r.profile)}</section>`).join('')}
${
  reproduction(data)
    ? `<section><h2>Repeat a failure</h2><pre>${e(reproduction(data).command)}</pre>
<p>Starts a fresh session. The model may produce a different response.${m.customPack ? ' Supply your own tasks.json.' : ''}</p></section>`
    : ''
}
${
  tune
    ? `<section><h2>Search</h2><p>${s.search.n} runs · ${seconds(s.search.ms)} · ${number(s.search.tokens)} tokens${s.candidate ? ' · Selected ' + e(s.candidate) : ''}</p>
<div class="scroll"><table>${metricHead}<tbody>${Object.keys(m.profiles)
        .map((k) => metrics(k, stats(results.filter((r) => r.profile === k))))
        .join('')}</tbody></table></div>
<details><summary>Search trials</summary>${results.map((r) => detail(r, r.id + ' / ' + r.profile)).join('')}</details></section>`
    : ''
}
${s.candidate ? `<section><h2>Tested change</h2><p>${s.recommend ? 'Eligible for a separate project agent.' : 'For inspection only. The default stays in place.'}</p><pre>${e(JSON.stringify(diff(s.candidate, m.noThinking), null, 2))}</pre></section>` : ''}
<section><h2>Run details</h2><dl>
${kv('Trials', rows.length + ' / ' + m.planned)}${kv('Timeout', seconds(m.timeout))}${kv('Step limit', m.steps)}
${kv('Warm-up', seconds(m.warmups.reduce((n, t) => n + t.ms, 0)))}${kv('Runtime', m.platform + ' · Node ' + m.node)}
${kv('Model digest', m.model.digest)}${kv('Task pack', m.pack)}
</dl></section><footer>Agent Autotune ${e(m.release)} &nbsp; / &nbsp; ${source}</footer>
</main><script>${script}</script></body></html>`
}

export function reproduction({ rows, manifest: m }) {
  const r = rows.find((row) => row.split !== 'search' && row.status !== 'pass')
  if (!r) return null
  const cmd = [
    'agent-autotune',
    'check',
    '--model',
    m.model.name,
    '--profile',
    r.profile,
    '--timeout',
    Math.ceil(m.timeout / 1000) + 's',
    '--steps',
    m.steps,
  ]
  if (m.noThinking) cmd.push('--no-thinking')
  if (m.pack !== 'build-id-v1') cmd.push('--task', r.id)
  if (m.pack === transferHash) cmd.push('--pack', 'transfer')
  else if (m.customPack) cmd.push('--pack', 'tasks.json')
  const command = cmd.join(' ')
  const md = [
    `# ${r.id} · ${r.status}`,
    '',
    `OpenCode ${m.opencode} · Ollama ${m.model.server} · ${m.model.name} · ${m.model.quant}`,
    `Model digest ${m.model.digest}`,
    `Task pack ${m.pack}`,
    '',
    '```sh',
    command,
    '```',
    '',
    `The observed run ended after ${seconds(r.ms)} with ${r.visible.join('/')} public and ${r.hidden.join('/')} hidden tests passing.`,
    '',
    ...(r.testFailure ? [`Grader result · ${r.testFailure}`, ''] : []),
    '| Turn | Results in | Calls out | Finish |',
    '| --- | --- | --- | --- |',
    ...r.turns.map(
      (t, i) =>
        `| ${i + 1} | ${t.received.join(', ')} | ${t.calls.join(', ')} | ${t.finish ?? 'unknown'} |`,
    ),
    '',
    'A rerun samples a new response.' +
      (m.customPack ? ' This case needs the original custom pack.' : ''),
    '',
  ].join('\n')
  return { command, md }
}

export function emit(data, dir) {
  const report = verifyRecord(data)
  save(join(dir, 'report.json'), JSON.stringify(report, null, 2) + '\n')
  save(join(dir, 'report.html'), html(report))
  const repro = reproduction(report)
  if (repro) save(join(dir, 'repro.md'), repro.md)
  if (report.summary.recommend && !report.recording) {
    save(
      join(dir, 'candidate.json'),
      JSON.stringify(diff(report.summary.candidate, report.manifest.noThinking), null, 2) + '\n',
    )
  }
}
