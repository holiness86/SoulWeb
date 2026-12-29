(() => {
  const area = document.getElementById('tab-accounts')
  if (!area) return
  const rows = [...area.querySelectorAll('[data-member]')]
  area.querySelector('#account-search').addEventListener('input', event => {
    const term = event.target.value.trim().toLowerCase()
    for (const row of rows) row.hidden = !row.querySelector('summary').textContent.toLowerCase().includes(term)
    area.querySelector('#account-empty').hidden = !term || rows.some(row => !row.hidden)
  })
  for (const form of area.querySelectorAll('.account-form')) {
    const role = form.elements.namedItem('role')
    const grants = form.querySelector('[data-grants]')
    const fields = [...grants.querySelectorAll('[data-grant]')]
    const automatic = new Set()
    const find = page => fields.find(field => field.dataset.grant === page)
    const selection = field => field?.querySelector('input:checked')?.value || 'none'
    const radio = (field, level) => [...field.querySelectorAll('input[type="radio"]')].find(input => input.value === level)
    function set(field, level) {
      const current = radio(field, level)
      if (current) current.checked = true
    }
    function update() {
      const owner = role.value === 'admin'
      const finance = role.value === 'accountant'
      const tasks = selection(find('tasks')) !== 'none'
      form.querySelector('[data-finance]').hidden = !finance
      form.querySelector('[data-owner]').hidden = !owner
      for (const field of fields) {
        const page = field.dataset.grant
        const required = finance && ['invoices', 'dashboard', 'finance'].includes(page)
        const inherited = page === 'dailyreports' && tasks
        const none = radio(field, 'none')
        none.disabled = required || inherited
        if ((required || inherited) && selection(field) === 'none') {
          set(field, page === 'dashboard' ? 'view' : 'edit')
          automatic.add(field)
        } else if (!(required || inherited) && automatic.has(field)) {
          set(field, 'none')
          automatic.delete(field)
        }
        const note = field.querySelector('[data-grant-rule]')
        note.hidden = !(required || inherited)
        note.textContent = required ? 'دسترسی پایه نقش حسابدار' : inherited ? 'دسترسی مرتبط با وظایف' : ''
      }
      grants.hidden = grants.disabled = owner
      const enabled = fields.filter(field => selection(field) !== 'none').length
      grants.querySelector('[data-grant-count]').textContent = enabled.toLocaleString('fa-IR') + ' از ' + fields.length.toLocaleString('fa-IR') + ' بخش'
      const first = fields[0]?.querySelector('input')
      if (first) first.setCustomValidity(owner || enabled ? '' : 'دست کم یک بخش را انتخاب کنید.')
    }
    form.addEventListener('change', event => {
      const field = event.target.closest('[data-grant]')
      if (field) automatic.delete(field)
      update()
    })
    // The server already applies the automatic defaults. Do not turn them into
    // permanent explicit grants just because they are displayed by this UI.
    form.addEventListener('formdata', event => {
      for (const field of automatic) event.formData.delete('permissions[' + field.dataset.grant + ']')
    })
    for (const button of grants.querySelectorAll('[data-level]')) {
      button.addEventListener('click', () => {
        automatic.clear()
        for (const field of fields) set(field, button.dataset.level)
        update()
      })
    }
    update()
  }
})()
