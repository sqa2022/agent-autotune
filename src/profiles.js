export const profiles = {
  default: {},
  concise: {
    prompt:
      'You are a coding agent. Use tools directly. Inspect the relevant file before making a minimal edit. Test the result. Finish with one short sentence. Follow repository instructions and respect permissions.',
  },
  direct: { reasoningEffort: 'none' },
  serial: {
    prompt:
      'You are a coding agent. Call one tool at a time. Wait for the file contents before editing. Copy the exact text you intend to replace. Wait for the edit to succeed before testing. Fix failing tests, then stop. Follow repository instructions and respect permissions. /no_think',
  },
}
export function profile(name) {
  if (!Object.hasOwn(profiles, name))
    throw Error(`Unknown profile "${name}". Choose ${Object.keys(profiles).join(', ')}.`)
  return profiles[name]
}

export function observed(name, turns) {
  const config = profile(name)
  const active = turns.filter((t) => t.tools.length)
  return (
    active.length > 0 &&
    active.every(
      (t) =>
        (config.prompt === undefined || t.promptApplied) &&
        (config.reasoningEffort === undefined || t.effort === config.reasoningEffort),
    )
  )
}

export function diff(name) {
  return { agent: { build: profile(name) } }
}
