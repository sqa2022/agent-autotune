import test from 'node:test'
import assert from 'node:assert/strict'
import { cacheStats, formatCache } from '../src/cache.js'

test('cache counters use nearest-rank percentiles and never include raw lines', async () => {
  const s = await cacheStats([
    'model path /private/source secret',
    'srv load_model: prompt cache is enabled, size limit: 8192 MiB',
    'srv update: - cache state: 1 prompt, 8.75 MiB',
    'srv update: - cache state: 2 prompts, 110.2 MiB',
    'slot 0: prompt cache restore took 54.0 ms',
    'slot 0: prompt cache restore took 3.2 ms',
    'slot 0: prompt cache restore took 12.4 ms',
    'slot 0: prompt cache update took 1500.3 ms',
  ])
  assert.equal(s.peakMiB, 110.2)
  assert.deepEqual(s.restore, { count: 3, medianMs: 12.4, p95Ms: 54, maxMs: 54 })
  assert.equal(s.update.count, 1)
  assert.ok(!JSON.stringify(s).includes('private'))
  assert.match(formatCache(s), /8192 MiB/)
  assert.match(formatCache(await cacheStats([])), /No prompt-cache/)
})
