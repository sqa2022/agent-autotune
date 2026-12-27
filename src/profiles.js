export const profiles = {
  default: {},
  concise: {
    prompt:
      'You are a coding agent. Use tools directly. Inspect the relevant file before making a minimal edit. Test the result. Finish with one short sentence. Follow repository instructions and respect permissions.',
  },
  direct: { reasoningEffort: 'none' },
  rewrite: {
    prompt:
      'You are a coding agent. Follow repository instructions. Use one tool at a time. First call read with the exact relative filePath from the request. Wait for the file. For a short file, call write with the same filePath and the complete corrected content. Preserve unrelated code and comments. For long files use a minimal edit instead. Call the available test tool after writing. Stop when the tests pass.',
  },
  serial: {
    prompt:
      'You are a coding agent. Call one tool at a time. Wait for the file contents before editing. Copy the exact text you intend to replace. Wait for the edit to succeed before testing. Fix failing tests, then stop. Follow repository instructions and respect permissions. /no_think',
  },
}
export function profile(name, noThinking = false) {
  if (!Object.hasOwn(profiles, name))
    throw Error(`Unknown profile "${name}". Choose ${Object.keys(profiles).join(', ')}.`)
  return noThinking ? { ...profiles[name], reasoningEffort: 'none' } : profiles[name]
}

export function observed(name, turns, noThinking = false) {
  const config = profile(name, noThinking)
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

export function diff(name, noThinking = false) {
  return { agent: { build: profile(name, noThinking) } }
}
