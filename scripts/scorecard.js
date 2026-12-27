import { audit, readEvolution, recordings } from '../src/proof.js'
import { failures } from '../src/comparison.js'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
const seconds = (ms) => (ms / 1000).toFixed(1)
export async function scorecard() {
  const header = [
    '| Run | Setup | Pass | Extra failures | Changed | Timeout | Seconds | Top miss |',
    '| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |',
  ]
  let attempts = 0,
    checks = 0
  for (const id of recordings) {
    const { data: d, dir } = readEvolution(id)
    const proof = await audit(d, dir)
    for (const r of d.rows) {
      if (d.manifest.reusedSearch && r.split === 'search') continue
      attempts++
      checks += r.visible[1] + r.hidden[1]
    }
    for (const [i, arm] of ['baseline', 'manual', 'learned'].entries()) {
      const name = ['Default', 'Manual', d.selected.mode === 'default' ? 'Retest' : 'Learned'][i]
      const rows = d.rows.filter((r) => r.arm === arm)
      const n = (fn) => rows.filter(fn).length
      const passes = n((r) => r.status === 'pass')
      const extra = proof.extra.trials.filter((t) => t.arm === arm && t.failed > 0).length
      const [first] = failures(rows)
      const fields = [
        i === 0 ? '[' + id + '](../recordings/' + id + '/report.json)' : '',
        name,
        passes + '/' + rows.length,
        passes ? extra : '—',
        n((r) => r.edited),
        n((r) => r.status === 'timeout'),
        seconds(rows.reduce((total, r) => total + r.ms, 0)),
        first ? first.stage + ' (' + first.n + ')' : '—',
      ]
      header.push('| ' + fields.join(' | ') + ' |')
    }
  }
  return [
    attempts +
      ' distinct attempts and ' +
      checks +
      ' original test cases scored, including search. Reused search rows count once.',
    '',
    ...header,
  ].join('\n')
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  console.log(await scorecard())
