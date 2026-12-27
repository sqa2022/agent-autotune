import { readFileSync, readdirSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { loadPack } from '../src/pack.js'
import { readRecord } from '../src/records.js'
import { html } from '../src/report.js'

for (const dir of ['bin', 'src', 'scripts', 'test']) {
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.js'))) {
    execFileSync(process.execPath, ['--check', join(dir, file)])
  }
}
const pack = await loadPack()
const examples = ['qwen3-1.7b', 'qwen3-4b']
for (const name of examples) {
  const path = `recordings/${name}.json`
  const recording = readRecord(path)
  const { rows, manifest, summary } = recording
  assert.equal(recording.recording, true)
  assert.equal(summary.complete, true)
  assert.equal(manifest.pack, pack.hash)
  assert.equal(manifest.model.name.replace(':', '-'), name)
  assert.equal(rows.length, 42)
  assert.deepEqual(JSON.parse(readFileSync(path)).summary, summary)
  const page = html(recording)
  assert.match(page, /Recorded run/)
  assert.doesNotMatch(page, /(?:src|href)="https?:/i)
  const text = JSON.stringify(recording)
  assert.doesNotMatch(
    text,
    /(?:[A-Z]:\\\\|\/Users\/|\/home\/|@localhost|apiKey|tool_call_id|Bearer |127\.0\.0\.1)/i,
  )
  console.log(`${name} · ${rows.length} trials · ${summary.reason}`)
}
