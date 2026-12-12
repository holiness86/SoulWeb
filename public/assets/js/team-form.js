document.querySelectorAll('[data-repeater]').forEach(group => {
  const rows = group.querySelector('[data-rows]')
  const add = group.querySelector('[data-add]')
  const updateLimit = () => { add.disabled = rows.childElementCount >= 20 }
  updateLimit()
  add.addEventListener('click', () => {
    rows.append(group.querySelector('template').content.cloneNode(true))
    rows.lastElementChild.querySelector('input').focus()
    updateLimit()
  })
  rows.addEventListener('click', event => {
    const remove = event.target.closest('[data-remove]')
    if (!remove) return
    remove.closest('[data-row]').remove()
    updateLimit()
    add.focus()
  })
})
