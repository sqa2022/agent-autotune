import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveBinary, version } from '../src/opencode.js'
import { canary } from '../src/canary.js'

const binary = resolveBinary()
const enabled = Boolean(process.env.OPENCODE_BIN)
for (const kind of ['edit', 'parallel', 'compaction']) {
  test(
    `OpenCode · ${kind}`,
    { skip: enabled ? false : 'Set OPENCODE_BIN to exercise the native client.' },
    async () => {
      assert.match(version(binary), /^1\./)
      const result = await canary({ kind, binary, timeout: 60000 })
      assert.equal(result.status, 'pass', JSON.stringify(result))
      assert.equal(result.verified, true)
      assert.ok(Object.values(result.evidence).every(Boolean))
      assert.deepEqual(
        result.tools.map((t) => t.tool),
        kind === 'parallel' ? ['read', 'read', 'edit', 'checks_run'] : ['read', 'edit', 'checks_run'],
      )
    },
  )
}
