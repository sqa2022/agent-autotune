import { createReadStream } from 'node:fs'
import { createInterface } from 'node:readline'

function distribution(values) {
  if (!values.length) return null
  const sorted = values.sort((a, b) => a - b)
  const quantile = (q) => sorted[Math.ceil(sorted.length * q) - 1]
  return { count: values.length, medianMs: quantile(0.5), p95Ms: quantile(0.95), maxMs: sorted.at(-1) }
}

// Parse only llama-server timing counters. Paths, prompts and other logs stay local.
export async function cacheStats(lines) {
  const saves = [],
    restores = [],
    updates = []
  const limits = new Set()
  let peakMiB = null
  for await (const line of lines) {
    let match
    if ((match = /prompt cache is enabled, size limit: (\d+(?:\.\d+)?) MiB/.exec(line)))
      limits.add(+match[1])
    if (/prompt cache is disabled/.test(line)) limits.add(0)
    if ((match = /cache state: \d+ prompts?, ([\d.]+) MiB/.exec(line))) {
      if (Number.isFinite(+match[1])) peakMiB = Math.max(peakMiB ?? 0, +match[1])
    }
    if ((match = /prompt cache (save|restore|update) took (\d+(?:\.\d+)?) ms/.exec(line))) {
      const group = { save: saves, restore: restores, update: updates }[match[1]]
      group.push(+match[2])
    }
  }
  return {
    limitsMiB: [...limits],
    peakMiB,
    save: distribution(saves),
    restore: distribution(restores),
    update: distribution(updates),
  }
}

export function analyzeLog(file) {
  return cacheStats(
    createInterface({ input: createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity }),
  )
}

export function formatCache(s) {
  const lines = [
    'Ollama · llama-server prompt cache',
    `Limit   ${s.limitsMiB.join(', ') || 'unknown'} MiB    Peak observed   ${s.peakMiB ?? 'unknown'} MiB`,
  ]
  for (const key of ['save', 'restore', 'update']) {
    const d = s[key]
    if (d)
      lines.push(
        `${key.padEnd(9)} ${d.count} samples    median ${d.medianMs} ms    p95 ${d.p95Ms} ms    max ${d.maxMs} ms`,
      )
  }
  if (s.restore || s.update || s.save) {
    lines.push('Updates may include saves and restores. Do not add the three timings.')
  } else lines.push('No prompt-cache timings found in this log.')
  return lines.join('\n')
}
