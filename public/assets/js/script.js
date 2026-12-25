// Keep native form submission available when JavaScript is unavailable.
(() => {
  const form = document.querySelector('.contact-form')
  if (!form) return
  const fields = [...form.querySelectorAll('[required]')]
  const button = form.querySelector('button[type=submit]')
  const notice = form.querySelector('[role=status]')
  const params = new URLSearchParams(location.search)
  const service = params.get('service')
  const plan = params.get('plan')?.trim().slice(0,100)
  if (plan && !form.elements.message.value) {
    form.elements.message.value = 'درباره بستهٔ «' + plan + '» پرسشی دارم.\n'
  }
  const options = new Map([['custom','dedicated'], ['store','ecommerce'], ['design','uiux'], ['wordpress','wordpress']])
  if (options.has(service)) form.elements.projectType.value = options.get(service)

  function validate(field) {
    field.setCustomValidity(field.value.trim() ? '' : 'این بخش را تکمیل کنید.')
    const valid = field.validity.valid
    field.classList.toggle('is-invalid', !valid)
    field.setAttribute('aria-invalid', String(!valid))
    return valid
  }
  function show(message, state) {
    notice.dataset.state = state
    notice.textContent = message
  }
  function pending(value) {
    button.disabled = value
    button.setAttribute('aria-busy', String(value))
    button.querySelector('.spinner-border').hidden = !value
    button.querySelector('[data-submit]').textContent = value ? 'در حال ارسال…' : 'ارسال پیام'
  }
  for (const field of fields) {
    field.addEventListener('blur', () => validate(field))
    field.addEventListener('input', () => {
      if (field.hasAttribute('aria-invalid')) validate(field)
      if (!button.disabled) show('', '')
    })
  }
  form.addEventListener('submit', async event => {
    event.preventDefault()
    if (button.disabled) return
    const invalid = fields.filter(field => !validate(field))
    if (invalid.length) {
      show('بخش‌های مشخص‌شده را بررسی کنید.', 'error')
      invalid[0].focus()
      return
    }
    if (!navigator.onLine) return show('اینترنت قطع است. پس از اتصال، پیام را دوباره بفرستید.', 'error')
    const body = new URLSearchParams(new FormData(form))
    pending(true)
    show('در حال ارسال پیام…', 'loading')
    try {
      const response = await fetch(form.action, { method:'POST', headers:{ Accept:'application/json' }, body })
      const result = await response.json()
      if (!response.ok || !result.success) return show(result.message || 'پیام ثبت نشد. دوباره تلاش کنید.', 'error')
      if (body.toString() === new URLSearchParams(new FormData(form)).toString()) form.reset()
      fields.forEach(field => field.removeAttribute('aria-invalid'))
      show(result.message, 'success')
    } catch {
      show('نتوانستیم ثبت پیام را تأیید کنیم. متن پیام در فرم مانده است. اتصال را بررسی کنید.', 'error')
    } finally { pending(false) }
  })
  form.noValidate = true
})()
