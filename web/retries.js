import { parseTraces, analyzeAttempts } from '../src/retry-analysis.js'

const get = (id) => document.getElementById(id)
const show = (id, value) => {
  get(id).textContent = value
}
const number = (n) => n.toLocaleString('en-US')
const percentText = (n) => (n === null ? '—' : n.toFixed(2) + '%')
const plural = (n, word) => number(n) + ' ' + word + (n === 1 ? '' : 's')
const el = (tag, text) => {
  const node = document.createElement(tag)
  if (text !== undefined) node.textContent = text
  return node
}
const example = get('sample').textContent
const sampleRows = parseTraces(example)
const urlOptions = new URLSearchParams(globalThis.location.hash.slice(1))
let all,
  rows,
  limit,
  report,
  index,
  own = false
let modelMap
const action = get('dialog')

function start(data, fromFile = false, initial = false) {
  own = fromFile
  all = data
  modelMap = new Map()
  for (const row of all) {
    if (!modelMap.has(row.model)) modelMap.set(row.model, [])
    modelMap.get(row.model).push(row)
  }
  const models = get('models')
  const option = (value, text) => {
    const o = el('option', text)
    o.value = value
    return o
  }
  models.replaceChildren(option('', 'All ' + plural(modelMap.size, 'model')))
  for (const name of modelMap.keys()) models.append(option(name, name))
  if (initial && modelMap.has(urlOptions.get('model'))) models.value = urlOptions.get('model')
  else if (modelMap.size === 1) models.selectedIndex = 1
  get('reset').hidden = !own
  get('training').hidden = own
  document.querySelector('#learn h2').textContent = own
    ? 'Test a rule on new tasks'
    : 'Picking a rule for seven models'
  choose()
  filter(initial ? Number(urlOptions.get('limit')) : null)
}
function filter(target) {
  rows = modelMap.get(get('models').value) ?? all
  const max = rows.reduce((depth, row) => Math.max(depth, row.timeline.length), 0)
  const select = get('limit'),
    group = get('options')
  select.replaceChildren()
  group.replaceChildren()
  select.hidden = max <= 7
  group.hidden = !select.hidden
  for (let i = 1; i <= max; i++) {
    const option = el('option', plural(i, 'attempt'))
    option.value = String(i)
    select.append(option)
    if (select.hidden) {
      const button = el('button', i)
      button.setAttribute('aria-label', plural(i, 'attempt'))
      button.onclick = () => update(i)
      group.append(button)
    }
  }
  update(Number.isInteger(target) && target > 0 ? Math.min(max, target) : Math.max(1, max - 1))
}
function bar(value, max, formatted) {
  const cell = el('td'),
    wrap = el('div'),
    track = el('div'),
    fill = el('i')
  wrap.className = 'bar'
  fill.style.width = (max ? (100 * value) / max : 0) + '%'
  if (value) fill.style.minWidth = '2px'
  else fill.hidden = true
  track.append(fill)
  wrap.append(track, el('span', formatted))
  cell.append(wrap)
  return cell
}
function update(n) {
  get('manual').hidden = true
  show('shareNote', '')
  limit = n
  index = 0
  report = analyzeAttempts(rows, n)
  const { attempts, evaluation: x } = report
  if (globalThis.location.protocol === 'https:') {
    const hash = new URLSearchParams({ limit: n })
    if (get('models').value) hash.set('model', get('models').value)
    globalThis.history.replaceState(null, '', globalThis.location.pathname + (own ? '' : '#' + hash))
  }
  get('limit').value = String(n)
  Array.from(get('options').children).forEach((button, i) =>
    button.setAttribute('aria-pressed', i + 1 === n),
  )
  show(
    'dataset',
    (own ? 'Local log' : 'MBPP') + ' · ' + plural(x.n, 'run') + ' · ' + number(x.tokens) + ' tokens',
  )
  show('saved', number(x.saved))
  get('saved').style.fontSize = x.saved > 99999999 ? '1.75em' : ''
  show('rates', percentText(x.totalSavings) + ' of all tokens')
  show('calls', plural(x.skipped, 'call') + ' skipped')
  show('lost', number(x.lost))
  if (x.lost) get('lost').href = '#cases'
  else get('lost').removeAttribute('href')
  show('kept', number(x.kept) + ' of ' + number(x.passed) + ' kept')
  show(
    'remaining',
    x.retryTokens ? percentText(x.retrySavings) + ' of retry tokens saved' : 'No retries in this log',
  )
  const maxTokens = Math.max(...attempts.map((a) => a.tokens))
  const maxSuccess = Math.max(...attempts.map((a) => a.passed))
  const body = get('steps')
  body.replaceChildren()
  for (const a of attempts) {
    const tr = el('tr')
    if (a.attempt > n) tr.classList.add('skip')
    if (a.attempt === n + 1) tr.classList.add('cut')
    const name = el('th', a.attempt)
    name.scope = 'row'
    name.setAttribute('aria-label', 'Attempt ' + a.attempt + (a.attempt > n ? ', skipped' : ', kept'))
    tr.append(
      name,
      el('td', number(a.calls)),
      bar(a.tokens, maxTokens, number(a.tokens)),
      bar(a.passed, maxSuccess, number(a.passed)),
      el('td', a.passed ? number(Math.round(a.tokens / a.passed)) : '—'),
    )
    body.append(tr)
  }
  show(
    'cost',
    x.lost
      ? 'Which passes would you lose?'
      : x.skipped
        ? 'Every pass survives this limit.'
        : 'All recorded calls fit.',
  )
  get('case').hidden = get('pager').hidden = !x.lost
  if (x.lost) inspect(0)
}
function inspect(delta) {
  const { missed } = report.evaluation
  index = (index + delta + missed.length) % missed.length
  const { id, model, stoppedAfter, solvedOn } = missed[index]
  const { timeline, total } = modelMap.get(model).find((r) => r.id === id)
  show('position', number(index + 1) + ' / ' + number(missed.length))
  get('next').disabled = get('back').disabled = missed.length === 1
  show('identity', id + ' · ' + model)
  show(
    'extra',
    'Pass on try ' + solvedOn + ' · ' + plural(total - timeline[stoppedAfter - 1].cost, 'extra token'),
  )
  get('timeline').replaceChildren(
    ...timeline.map((step, i) => {
      const li = el('li')
      if (i >= stoppedAfter) li.className = 'cut'
      li.append(
        el('b', 'Try ' + step.count),
        el('span', step.previousEvent.replaceAll('_', ' ')),
        el('span', number(step.cost - (timeline[i - 1]?.cost ?? 0)) + ' tokens'),
      )
      return li
    }),
  )
}
function choose() {
  show('copy', 'Copy')
  if (own) {
    show(
      'comparison',
      'Split your tasks into two logs. The CLI uses the first to pick a stopping rule. The second tells you which models would lose too many passes.',
    )
    show('command', 'agent-autotune retries --train train.jsonl --test test.jsonl --retain 95 --check')
    return
  }
  const p = JSON.parse(get('plans').textContent)[get('goal').selectedIndex]
  show('policy', p.rule.charAt(0).toUpperCase() + p.rule.slice(1) + '.')
  const result = p.saved
    ? p.below.length
      ? p.below.join(', ') + ' fell short of the target.'
      : 'All seven models cleared the target.'
    : 'The rule saved no tokens.'
  show(
    'comparison',
    'On MBPP, this rule kept ' +
      p.late +
      ' of ' +
      p.total +
      ' late passes and saved ' +
      number(p.saved) +
      ' tokens. ' +
      result,
  )
  show(
    'command',
    'npx --yes https://github.com/sqa2022/agent-autotune/releases/download/v@@VERSION@@/agent-autotune-@@VERSION@@.tgz retries --retain ' +
      p.retain,
  )
}
get('goal').onchange = choose
get('lost').onclick = (ev) => {
  ev.preventDefault()
  if (report.evaluation.lost) get('cases').scrollIntoView()
}
get('share').onclick = async () => {
  const { attempts, evaluation: x } = report
  const lines = [
    '**Retry replay · ' + plural(x.n, 'run') + ' · ' + plural(limit, 'attempt') + ' max**',
    '',
    'Stopping here would skip ' +
      plural(x.skipped, 'call') +
      ' and save ' +
      plural(x.saved, 'token') +
      ' (' +
      percentText(x.totalSavings) +
      ' overall). ' +
      number(x.kept) +
      ' of ' +
      number(x.passed) +
      ' passes would remain.',
    '',
    '| Try | Calls | Tokens | New passes |',
    '| ---: | ---: | ---: | ---: |',
    ...attempts.map(
      (a) => '| ' + [a.attempt, a.calls, a.tokens, a.passed].map(number).join(' | ') + ' |',
    ),
    '',
  ]
  const params = new URLSearchParams({ limit })
  if (!own && get('models').value) params.set('model', get('models').value)
  lines.push(
    own
      ? '[Agent Autotune](https://github.com/sqa2022/agent-autotune)'
      : '[Replay on MBPP · ' +
          (get('models').value || 'all models') +
          '](https://sqa2022.github.io/agent-autotune/#' +
          params +
          ')',
  )
  const text = lines.join('\n')
  try {
    await globalThis.navigator.clipboard.writeText(text)
    show('shareNote', 'Copied')
  } catch {
    const output = get('manual')
    output.hidden = false
    output.value = text
    output.select()
    show('shareNote', 'Selected below')
  }
}
get('back').onclick = () => inspect(-1)
get('next').onclick = () => inspect(1)
get('models').onchange = () => filter(limit)
get('limit').onchange = () => update(Number(get('limit').value))
get('reset').onclick = () => start(sampleRows)
get('copy').onclick = async () => {
  const code = get('command')
  try {
    await globalThis.navigator.clipboard.writeText(code.textContent)
    show('copy', 'Copied')
  } catch {
    const range = document.createRange()
    range.selectNodeContents(code)
    const selection = globalThis.getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
    show('copy', 'Selected')
  }
}
get('download').onclick = () => {
  const url = URL.createObjectURL(new Blob([example], { type: 'application/x-ndjson' }))
  const link = el('a')
  link.href = url
  link.download = 'mbpp.jsonl'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
get('open').onclick = () => {
  get('error').hidden = true
  action.showModal()
}
get('close').onclick = () => action.close()
get('browse').onclick = () => get('file').click()
let currentLoad = 0
async function read(files) {
  const request = ++currentLoad
  try {
    if (files.length !== 1) throw Error('Choose one JSONL log.')
    const file = files[0]
    if (file.size > 16 * 1024 * 1024) throw Error('Use the CLI for logs over 16 MiB.')
    const text = await file.text()
    if (request !== currentLoad) return
    const data = parseTraces(text)
    start(data, true)
    action.close()
    globalThis.scrollTo(0, 0)
  } catch (e) {
    show('error', e.message)
    get('error').hidden = false
    if (!action.open) action.showModal()
  } finally {
    get('file').value = ''
  }
}
get('file').onchange = (ev) => read(ev.target.files)
document.addEventListener('dragover', (ev) => ev.preventDefault())
document.addEventListener('drop', (ev) => {
  ev.preventDefault()
  read(ev.dataTransfer.files)
})
start(sampleRows, false, true)
