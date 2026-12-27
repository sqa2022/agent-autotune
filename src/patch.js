import { assessFile } from './judge.js'

const text = { type: 'string' }
export const edits = {
  range: {
    description:
      'Replace an inclusive range of numbered source lines and run the public tests. Use original 1-based line numbers. Supply complete new lines without any numbers. Every change starts from the original file.',
    fields: {
      first: { type: 'integer', minimum: 1 },
      last: { type: 'integer', minimum: 1 },
      replacement: text,
    },
  },
  exact: {
    description:
      'Replace one unique literal substring of the original file and run the public tests. Each attempt starts from the original file. Include exact whitespace and punctuation in before.',
    fields: { before: text, after: text },
  },
  file: {
    description:
      'Save the entire corrected file and run the public tests. Supply the complete source including unchanged lines. No Markdown.',
    fields: { source: text },
  },
}
export function editSchema(mode) {
  const properties = edits[mode].fields
  return { type: 'object', properties, required: Object.keys(properties), additionalProperties: false }
}
export function numbered(s) {
  return s
    .split(/\r?\n/)
    .map((v, i) => String(i + 1).padStart(3) + ' | ' + v)
    .join('\n')
}
export function patch(original, mode, change) {
  const keys = Object.keys(edits[mode].fields)
  if (
    !change ||
    typeof change !== 'object' ||
    Object.keys(change).length !== keys.length ||
    !keys.every(
      (k) =>
        Object.hasOwn(change, k) &&
        (edits[mode].fields[k].type === 'string'
          ? typeof change[k] === 'string'
          : Number.isInteger(change[k])),
    )
  )
    throw Error('Invalid change fields')
  const eol = original.includes('\r\n') ? '\r\n' : '\n'
  const norm = (s) => s.replace(/\r?\n/g, eol)
  let source
  if (mode === 'file') {
    source = norm(change.source)
  } else if (mode === 'range') {
    const lines = original.split(/\r?\n/)
    const { first, last, replacement } = change
    if (first < 1 || last < first || last > lines.length)
      throw Error('Line range outside the original file')
    const insert = replacement === '' ? [] : replacement.replace(/\r?\n$/, '').split(/\r?\n/)
    lines.splice(first - 1, last - first + 1, ...insert)
    source = lines.join(eol)
  } else {
    const before = norm(change.before)
    if (!before || !original.includes(before)) throw Error('before did not match the original file')
    if (original.indexOf(before) !== original.lastIndexOf(before))
      throw Error('before matched more than once')
    source = original.replace(before, () => norm(change.after))
  }
  if (source === original) throw Error('No change to source')
  if (!source || source.includes('\0') || Buffer.byteLength(source) > 65536)
    throw Error('Invalid file size or contents')
  return source
}
export async function evaluatePublic(task, source) {
  if (!task.visible.length) return 'File updated. No public cases supplied.'
  const r = await assessFile(task, source, 'visible')
  return r.message ?? 'All ' + task.visible.length + ' public cases passed.'
}
