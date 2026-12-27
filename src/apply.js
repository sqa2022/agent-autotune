import { lstatSync, mkdirSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { verifyRecord } from './records.js'
import { profile } from './profiles.js'
import { sha } from './pack.js'

function paths(project, create) {
  let base = realpathSync(project)
  for (const name of ['.opencode', 'agents']) {
    base = join(base, name)
    const stat = lstatSync(base, { throwIfNoEntry: false })
    if (stat && (!stat.isDirectory() || stat.isSymbolicLink()))
      throw Error('Refusing a linked or non-directory agent path.')
    if (!stat && create) mkdirSync(base)
  }
  return { file: join(base, 'local-tuned.md'), receipt: join(base, '.local-tuned.sha256') }
}

export function renderAgent(record) {
  const { manifest, summary, recording } = verifyRecord(record)
  if (!summary.recommend || recording || manifest.mode !== 'tune')
    throw Error('Only a qualifying local tune can be applied.')
  const settings = profile(summary.candidate, manifest.noThinking)
  const model = manifest.model.name
  return [
    '---',
    'description: Local coding profile measured by Agent Autotune',
    'mode: primary',
    'model: ollama/' + model,
    'steps: ' + manifest.steps,
    ...(settings.reasoningEffort ? ['reasoningEffort: ' + settings.reasoningEffort] : []),
    '---',
    ...(settings.prompt ? [settings.prompt] : []),
    '',
  ].join('\n')
}

export function apply(record, project, write) {
  const content = renderAgent(record)
  const { file, receipt } = paths(project, write)
  if (lstatSync(file, { throwIfNoEntry: false }) || lstatSync(receipt, { throwIfNoEntry: false })) {
    throw Error('A local-tuned agent or receipt already exists. Nothing was overwritten.')
  }
  if (write) {
    writeFileSync(receipt, sha(content) + '\n', { flag: 'wx', mode: 0o600 })
    try {
      writeFileSync(file, content, { flag: 'wx', mode: 0o600 })
    } catch (error) {
      unlinkSync(receipt)
      throw error
    }
  }
  return { action: write ? 'created' : 'preview', file, content }
}

export function undo(project, write) {
  const { file, receipt } = paths(project, false)
  for (const path of [file, receipt]) {
    if (!lstatSync(path, { throwIfNoEntry: false })?.isFile())
      throw Error('No regular local-tuned file and receipt found.')
  }
  const content = readFileSync(file, 'utf8')
  if (sha(content) !== readFileSync(receipt, 'utf8').trim())
    throw Error('The agent has changed since installation. Kept your edits.')
  if (write) {
    unlinkSync(file)
    unlinkSync(receipt)
  }
  return { action: write ? 'removed' : 'would remove', file }
}
