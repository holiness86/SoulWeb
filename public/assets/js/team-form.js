document.querySelectorAll('[data-repeater]').forEach(group => {
  const rows = group.querySelector('[data-rows]')
  const add = group.querySelector('[data-add]')
  const count = group.querySelector('[data-row-count]')
  const empty = group.querySelector('[data-empty]')
  const updateLimit = () => {
    const total = rows.childElementCount
    add.disabled = total >= 20
    if (count) count.textContent = total.toLocaleString('fa-IR') + ' از ۲۰'
    if (empty) empty.hidden = total !== 0
  }
  function updateIcon(field) {
    const icon = field.querySelector('[data-icon-select]').value
    field.querySelector('[data-icon-preview]').className = 'bi bi-' + (icon || 'link-45deg')
    field.querySelectorAll('[data-icon-choice]').forEach(button => {
      button.setAttribute('aria-pressed', String(icon === button.dataset.iconChoice))
    })
  }
  function initRow(row) {
    const field = row.querySelector('[data-icon-field]')
    if (!field) return
    field.querySelector('[data-icon-picker]').hidden = false
    updateIcon(field)
  }
  Array.from(rows.children).forEach(initRow)
  updateLimit()
  add.addEventListener('click', () => {
    if (rows.childElementCount >= 20) return
    rows.append(group.querySelector('template').content.cloneNode(true))
    initRow(rows.lastElementChild)
    rows.lastElementChild.querySelector('input').focus()
    updateLimit()
  })
  rows.addEventListener('change', event => {
    if (event.target.matches('[data-icon-select]')) updateIcon(event.target.closest('[data-icon-field]'))
  })
  rows.addEventListener('click', event => {
    const choice = event.target.closest('[data-icon-choice]')
    if (choice) {
      const field = choice.closest('[data-icon-field]')
      const select = field.querySelector('[data-icon-select]')
      select.value = choice.dataset.iconChoice
      updateIcon(field)
      field.querySelector('[data-icon-picker]').open = false
      select.focus()
      return
    }
    const remove = event.target.closest('[data-remove]')
    if (!remove) return
    const row = remove.closest('[data-row]')
    const next = row.nextElementSibling || row.previousElementSibling
    row.remove()
    updateLimit()
    const focus = next && next.querySelector('input')
    ;(focus || add).focus()
  })
})
