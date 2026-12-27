for (const button of document.querySelectorAll('[data-filter]')) {
  button.addEventListener('click', () => {
    const which = button.dataset.filter
    for (const control of document.querySelectorAll('[data-filter]')) {
      control.setAttribute('aria-pressed', String(button === control))
    }
    let count = 0
    for (const group of document.querySelectorAll('.group')) {
      let matches = 0
      for (const round of group.querySelectorAll('.round')) {
        const result = round.dataset.result
        round.hidden =
          which === 'failure'
            ? !['win', 'loss', 'neither'].includes(result)
            : which === 'change' && !['win', 'loss'].includes(result)
        if (!round.hidden) matches++
      }
      group.hidden = matches === 0
      count += matches
    }
    document.getElementById('empty').hidden = count > 0
  })
}
