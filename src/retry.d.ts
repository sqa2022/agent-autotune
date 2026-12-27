export interface RetryRule {
  cap: number | null
  signal: 'feedback' | 'class' | 'none'
  streak: number | null
  from: number | null
}
export interface RetryProfile {
  schema: 'agent-autotune/retry-1'
  models: string[]
  rule: RetryRule
  retain?: number
  input?: { train: string; test: string }
}
export type Outcome = { event: string } & (
  { error?: string; same?: never } | { error?: never; same?: boolean }
)
export function signature(message: string): string
export function createRetryGuard(
  profile: RetryProfile,
  model: string,
): (result: Outcome) => 'retry' | 'stop' | 'pass'

export interface TraceStep {
  event: string
  tokens: number
  same?: boolean
}
export function createRetryTrace(
  id: string,
  model: string,
): {
  record(result: Outcome & { tokens: number }): void
  toJSON(): { id: string; model: string; steps: TraceStep[] }
}
