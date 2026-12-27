function bindFilters() {
  const toggles = document.querySelectorAll('button[data-filter]')
  function showTasks(filter, stage) {
    let count = 0
    for (const item of document.querySelectorAll('details.job')) {
      item.hidden = stage
        ? !item.dataset.failures.split('|').includes(stage)
        : filter !== 'all' && item.dataset[filter] !== 'true'
      if (!item.hidden) count++
    }
    for (const control of toggles)
      control.setAttribute('aria-pressed', String(control.dataset.filter === filter))
    document.querySelector('#empty').hidden = count > 0
    const result = document.querySelector('#filter-result')
    result.hidden = !stage
    result.textContent = stage
      ? stage + ' · ' + count + (count === 1 ? ' task' : ' tasks') + ' · Select All to clear.'
      : ''
  }
  for (const button of toggles) button.addEventListener('click', () => showTasks(button.dataset.filter))
  for (const button of document.querySelectorAll('button[data-stage]'))
    button.addEventListener('click', () => {
      showTasks(null, button.dataset.stage)
      document.querySelector('#validation').scrollIntoView()
      document.querySelector('button[data-filter=all]').focus({ preventScroll: true })
    })
}
bindFilters()
const picker = document.querySelector('#recording')
if (picker) {
  const current = document.querySelector('#current')
  const first = current.cloneNode(true)
  const switchRecording = () => {
    const selected = document.querySelector('#run-' + picker.value)
    const source = selected?.content ?? first
    current.replaceChildren(...source.cloneNode(true).childNodes)
    bindFilters()
  }
  picker.selectedIndex = 0
  for (const option of picker.options)
    if ('#' + option.value === document.location.hash) picker.value = option.value
  if (picker.selectedIndex > 0) switchRecording()
  picker.addEventListener('change', switchRecording)
  current.addEventListener('click', (event) => {
    const target = event.target.closest('button[data-other]')
    if (!target) return
    picker.value = target.dataset.other
    switchRecording()
    picker.focus()
    picker.scrollIntoView({ block: 'nearest' })
  })
}
