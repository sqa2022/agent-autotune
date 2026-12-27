// Inline the same replay engine used by the CLI. Only the bundled public MBPP
// projection is eligible for the static site or the downloadable HTML file.
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseTraces, explainRule } from '../src/retry-analysis.js'
import { budgetRun } from '../src/retry-budget.js'

const read = (path) =>
  readFileSync(new URL('../' + path, import.meta.url), 'utf8').replaceAll('\r\n', '\n')
const escape = (text) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
export function retryPage() {
  const { version } = JSON.parse(read('package.json'))
  const sample = read('examples/retries/mbpp.jsonl')
  if (parseTraces(sample).length !== 1799 || sample.includes('<')) throw Error('Unexpected sample')
  const script = ['src/retry.js', 'src/retry-analysis.js', 'web/retries.js']
    .map(read)
    .join('\n')
    .replace(/^import \{[^}]*\} from '[^']+'$/gm, '')
    .replace(/^export /gm, '')
    .replaceAll('@@VERSION@@', version)
  if (/<\/script|^import |^export /im.test(script)) throw Error('Cannot inline replay source')
  const plans = [90, 95, 98, 100].map((retain) => {
    const { rule, evaluation: x, byModel } = budgetRun({ retain })
    return {
      retain,
      rule: explainRule(rule),
      saved: x.saved,
      late: x.rescues - x.lost,
      total: x.rescues,
      below: byModel.filter((m) => !m.ok).map((m) => m.model),
    }
  })
  const fields = {
    PLANS: JSON.stringify(plans).replaceAll('<', '\\u003c'),
    HASH: createHash('sha256').update(script).digest('base64'),
    CSS: read('web/retries.css'),
    SCRIPT: script,
    SAMPLE: sample,
    LICENSE: escape(read('LICENSE') + '\nMBPP log projection\n\n' + read('examples/retries/LICENSE')),
  }
  return read('web/retries.html')
    .replace(/>\s*@@(SAMPLE|PLANS|CSS|SCRIPT)@@;?\s*</g, '>@@$1@@<')
    .replace(/@@([A-Z]+)@@/g, (_, key) => fields[key])
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const file = process.argv[2] || 'retries.html'
  writeFileSync(file, retryPage(), { flag: 'wx' })
  console.log('Open ' + file)
}
