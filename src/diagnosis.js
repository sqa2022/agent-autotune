// Observations, not inferred root causes. A row may contribute to more than one count.
export function diagnosis(rows) {
  const samples = rows.filter((r) => r.split !== 'search')
  const count = (f) => samples.filter(f).length
  const timed = count((r) => r.status === 'timeout')
  const late = count(
    (r) =>
      r.status === 'timeout' && r.edited && r.hidden[0] === r.hidden[1] && r.visible[0] === r.visible[1],
  )
  const parallel = count((r) => {
    const calls = r.turns.find((t) => t.calls.length)?.calls ?? []
    return calls.includes('read') && calls.some((c) => c === 'edit' || c === 'write')
  })
  const deniedReads = count((r) =>
    r.client.tools.some((t) => t.tool === 'read' && !t.ok && t.cause === 'permission'),
  )
  const editErrors = count((r) =>
    r.client.tools.some((t) => ['write', 'edit'].includes(t.tool) && !t.ok),
  )
  const notRun = count((r) => r.turns.some((t) => t.calls.length) && !r.client.tools.length)
  const unseen = count((r) => !r.applied)
  const publicOnly = count((r) => r.edited && r.visible[0] === r.visible[1] && r.hidden[0] < r.hidden[1])
  const noCheck = count((r) => r.status === 'pass' && !r.checked)
  const items = [
    [timed, 'Reached the time limit', 'timeout'],
    [late, 'File passed in a timed-out trial', 'timeout-pass'],
    [unseen, 'Could not verify the setting', 'unobserved'],
    [notRun, 'Tool call received without a client event', 'no-dispatch'],
    [parallel, 'Read and edit requested in the same first batch', 'batched-edit'],
    [deniedReads, 'OpenCode denied a read', 'read-denied'],
    [editErrors, 'At least one edit failed', 'edit-error'],
    [publicOnly, 'Public tests passed, hidden tests failed', 'hidden'],
    [noCheck, 'Passed without calling the test tool', 'unchecked'],
  ].filter(([n]) => n > 0)
  return {
    n: samples.length,
    items,
    hint:
      timed > samples.length / 2
        ? 'More than half of the runs timed out. Try a longer deadline before comparing quality.'
        : unseen || notRun
          ? 'Run canary to check the client, then probe the same model directly.'
          : deniedReads
            ? 'Check the read events. Only source.js and tests.json in the trial directory are readable.'
            : publicOnly
              ? 'Inspect the edge cases that the public tests missed.'
              : parallel && editErrors
                ? 'Check whether an edit was requested before the model saw the file.'
                : '',
  }
}
