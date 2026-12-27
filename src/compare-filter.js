for (const button of document.querySelectorAll('button[data-filter]')) {
  button.addEventListener('click', () => {
    const mode = button.dataset.filter
    let count = 0
    for (const item of document.querySelectorAll('details.job')) {
      item.hidden = mode !== 'all' && item.dataset[mode] !== 'true'
      if (!item.hidden) count++
    }
    for (const control of document.querySelectorAll('button[data-filter]'))
      control.setAttribute('aria-pressed', String(control === button))
    document.querySelector('#empty').hidden = count > 0
  })
}
