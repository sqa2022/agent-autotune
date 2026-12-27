import { createRetryGuard, createRetryTrace, type RetryProfile } from 'agent-autotune/retry'

const profile: RetryProfile = {
  schema: 'agent-autotune/retry-1',
  models: ['local'],
  rule: { signal: 'feedback', streak: 2, from: 2, cap: null },
}
const guard = createRetryGuard(profile, 'local')
const trace = createRetryTrace('job-1', 'local')
trace.record({ event: 'assertion', error: 'failed', tokens: 200 })
const action: 'retry' | 'stop' | 'pass' = guard({ event: 'assertion', same: false })
if (action === 'retry') trace.record({ event: 'pass', tokens: 310 })
const count: number = trace.toJSON().steps[0].tokens
void count
// @ts-expect-error a trace cannot mix raw feedback with its equality bit
trace.record({ event: 'fail', error: 'x', same: true, tokens: 100 })
// @ts-expect-error total tokens are required when recording a step
trace.record({ event: 'pass' })
