import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { assess, select } from './scoring.js'
import { profile } from './profiles.js'

const statuses = [
  'pass',
  'no-call',
  'no-dispatch',
  'no-edit',
  'failed-tests',
  'timeout',
  'client-error',
  'provider-error',
  'unobserved',
  'missing-result',
]

// Recompute the comparison. A report's embedded recommendation is never authoritative.
export function verifyRecord(data) {
  const { manifest: m, rows } = data
  const invalid = (reason) => {
    throw Error('Invalid run — ' + reason)
  }
  if (m?.schema !== 1 || !Array.isArray(rows) || !['tune', 'check'].includes(m.mode))
    invalid('unknown format')
  if (
    !/^[\w.-]+(?:\/[\w.-]+)*(?::[\w.-]+)?$/.test(m.model?.name ?? '') ||
    !/^[a-f0-9]{64}$/.test(m.model?.digest ?? '')
  )
    invalid('model identity')
  if (
    !Number.isSafeInteger(m.repeats) ||
    m.repeats < 1 ||
    !Number.isSafeInteger(m.planned) ||
    m.planned < 1 ||
    rows.length > m.planned
  )
    invalid('run counts')
  if (
    !Number.isSafeInteger(m.timeout) ||
    m.timeout < 1000 ||
    m.timeout > 86400000 ||
    !Number.isInteger(m.steps) ||
    m.steps < 2 ||
    m.steps > 12 ||
    m.repeats > 10 ||
    m.planned > 2200 ||
    typeof m.created !== 'string'
  )
    invalid('limits')
  const names = Object.keys(m.profiles)
  if (m.noThinking !== undefined && m.noThinking !== true) invalid('reasoning flag')
  if (
    names[0] !== 'default' ||
    names.some((n) => !isDeepStrictEqual(profile(n, m.noThinking), m.profiles[n]))
  )
    invalid('unrecognized profile')
  const ids = new Set()
  const families = new Map()
  const splits = new Map()
  const pairs = new Map()
  const searchSize = m.planned - m.validationCount * m.repeats * 2
  const tune = m.mode === 'tune'
  if (!tune && (m.validationCount !== 0 || m.planned !== 1)) invalid('check count')
  if (
    tune &&
    (names.length < 2 ||
      searchSize < names.length ||
      searchSize % names.length ||
      !Number.isInteger(m.validationCount) ||
      m.validationCount < 1)
  )
    invalid('split sizes')
  const selected = tune && rows.length >= searchSize ? select(rows, names.slice(1)) : null
  for (const [i, row] of rows.entries()) {
    const { id, family, split, round, status } = row
    if (![id, family].every((s) => typeof s === 'string' && /^[a-z][a-z0-9-]{0,47}$/.test(s)))
      invalid('task name')
    if (families.has(id) && families.get(id) !== family) invalid('task family')
    if (splits.has(family) && splits.get(family) !== split) invalid('family crosses splits')
    families.set(id, family)
    splits.set(family, split)
    const valid = i >= searchSize
    if (split !== (tune ? (valid ? 'validation' : 'search') : 'check')) invalid('split order')
    if (!(valid ? ['default', selected] : names).includes(row.profile)) invalid('unexpected profile')
    if (!Number.isInteger(round) || round < 1 || round > (valid ? m.repeats : 1)) invalid('round')
    const key = [id, round, row.profile].join('/')
    if (ids.has(key)) invalid('duplicate trial')
    ids.add(key)
    const unique = pairs.get(split) ?? new Set()
    unique.add(id)
    pairs.set(split, unique)
    if (
      (row.tokens !== null && (!Number.isSafeInteger(row.tokens) || row.tokens < 0)) ||
      typeof row.applied !== 'boolean' ||
      typeof row.edited !== 'boolean' ||
      !Number.isSafeInteger(row.ms) ||
      row.ms < 0 ||
      !statuses.includes(status) ||
      (row.testFailure !== undefined &&
        (status === 'pass' ||
          !['missing-source', 'load-error', 'call-error', 'unexpected-value'].includes(
            row.testFailure,
          ))) ||
      !Array.isArray(row.turns) ||
      !Array.isArray(row.client?.tools) ||
      [row.hidden, row.visible].some(
        (c) =>
          !Array.isArray(c) ||
          c.length !== 2 ||
          !c.every(Number.isSafeInteger) ||
          c[0] < 0 ||
          c[1] < 1 ||
          c[0] > c[1],
      )
    )
      invalid('trial data')
    if (
      status === 'pass' &&
      (!row.applied ||
        !row.edited ||
        [row.visible, row.hidden].some((x) => !Array.isArray(x) || !x[1] || x[0] !== x[1]))
    )
      invalid('unverified pass')
  }
  const complete = rows.length === m.planned
  if (
    complete &&
    tune &&
    (pairs.get('search')?.size !== searchSize / names.length ||
      pairs.get('validation')?.size !== m.validationCount)
  )
    invalid('incomplete pairs')
  return { ...data, summary: assess(m, rows, selected, complete) }
}

export const readRecord = (path) => verifyRecord(JSON.parse(readFileSync(path, 'utf8')))
