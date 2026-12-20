(() => {
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  const mode = matchMedia('(display-mode: standalone)')
  const supported = window.isSecureContext && 'serviceWorker' in navigator
  const installs = document.querySelectorAll('[data-install]')
  let standalone = Boolean(navigator.standalone || mode.matches)
  let pending = null
  let busy = false
  let registrationFailed = false

  function updateButtons() {
    for (const button of installs) {
      button.hidden = standalone
      button.disabled = busy
    }
  }

  function help() {
    if (document.querySelector('.sw-install-help[open]')) return
    const dialog = document.createElement('dialog')
    dialog.className = 'sw-install-help'
    dialog.setAttribute('aria-describedby', 'install-instructions')
    dialog.setAttribute('aria-labelledby', 'install-heading')
    const heading = document.createElement('h2')
    heading.id = 'install-heading'
    heading.textContent = 'نصب سُل وب'
    const message = document.createElement('p')
    message.id = 'install-instructions'
    if (!window.isSecureContext) message.textContent = 'برای نصب، نشانی سایت را با HTTPS باز کنید.'
    else if (registrationFailed) message.textContent = 'آماده‌سازی برنامه انجام نشد. اتصال را بررسی و صفحه را دوباره بارگذاری کنید.'
    else if (ios) message.textContent = 'در Safari روی دکمهٔ اشتراک‌گذاری بزنید، «افزودن به صفحهٔ اصلی» (Add to Home Screen) و سپس «افزودن» را انتخاب کنید.'
    else message.textContent = 'از منوی مرورگر «نصب برنامه» یا «افزودن به صفحهٔ اصلی» را انتخاب کنید. اگر این گزینه را نمی‌بینید، نصب قبلی برنامه را بررسی کنید یا سایت را در Chrome یا Edge باز کنید.'
    const close = document.createElement('button')
    close.type = 'button'
    close.autofocus = true
    close.className = 'sw-install'
    close.textContent = 'متوجه شدم'
    close.onclick = () => dialog.close()
    dialog.append(heading, message, close)
    dialog.onclose = () => dialog.remove()
    document.body.append(dialog)
    if (typeof dialog.showModal === 'function') dialog.showModal()
    else { dialog.remove(); window.alert(message.textContent) }
  }

  window.addEventListener('beforeinstallprompt', event => {
    if (!installs.length || standalone) return
    event.preventDefault()
    pending = event
    updateButtons()
  })
  window.addEventListener('appinstalled', () => {
    standalone = true
    pending = null
    updateButtons()
  })
  mode.addEventListener?.('change', event => {
    standalone = Boolean(navigator.standalone || event.matches)
    updateButtons()
  })
  for (const button of installs) button.addEventListener('click', async () => {
    if (busy || standalone) return
    if (!pending) return help()
    const prompt = pending
    pending = null
    busy = true
    updateButtons()
    try {
      await prompt.prompt()
      if ((await prompt.userChoice)?.outcome === 'accepted') standalone = true
    } catch { help() }
    finally { busy = false; updateButtons() }
  })
  updateButtons()
  if (!supported) return
  const registration = navigator.serviceWorker.register('/service-worker.js', { scope: '/', updateViaCache: 'none' })
    .then(() => navigator.serviceWorker.ready)
    .catch(error => {
      registrationFailed = true
      console.warn('Service worker registration failed', error)
      return null
    })

  const controls = document.querySelector('[data-pwa]')
  if (!controls) return
  const topic = controls.dataset.pwa
  const tickets = topic === 'tickets'
  const button = controls.querySelector('[data-push]')
  const status = controls.querySelector('[role=status]')
  if (ios && !standalone && tickets) {
    button.hidden = false
    button.onclick = () => alert('برای اعلان‌ها، از منوی اشتراک‌گذاری «افزودن به صفحهٔ اصلی» را بزنید و برنامه را از آنجا باز کنید.')
    return
  }
  if (!('PushManager' in window && 'Notification' in window) || (ios && !standalone)) return

  let active = false
  function render(value) {
    active = value
    const label = (active ? 'قطع اعلان ' : 'فعال‌سازی اعلان ') + (tickets ? 'تیکت‌ها' : 'نمونه‌کارهای جدید')
    button.title = label
    button.setAttribute('aria-label', label)
    button.setAttribute('aria-pressed', String(active))
    if (tickets) button.firstElementChild.className = active ? 'bi bi-bell-slash' : 'bi bi-phone-vibrate'
    else button.textContent = label
    button.hidden = false
  }
  function message(text) {
    if (tickets) window.alert(text)
    else status.textContent = text
  }
  async function sync(subscription, enabled) {
    const response = await fetch('/api/push', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Push': '1' },
      body: JSON.stringify({ topic, subscription, enabled })
    })
    if (!response.ok) throw Error()
    return response.json()
  }
  async function connect(reg) {
    if (!reg) return
    const manager = reg.pushManager
    const current = await manager.getSubscription()
    if (status) status.textContent = ''
    render(Boolean(current && (await sync(current)).enabled))
    button.onclick = async () => {
      button.disabled = true
      button.setAttribute('aria-busy', 'true')
      try {
        if (!active && Notification.permission !== 'granted' &&
            await Notification.requestPermission() !== 'granted') {
          return message('برای دریافت اعلان، دسترسی اعلان‌ها را در تنظیمات مرورگر فعال کنید.')
        }
        let subscription = await manager.getSubscription()
        if (!subscription && !active) {
          const response = await fetch('/api/push/key')
          if (!response.ok) throw Error()
          const { publicKey } = await response.json()
          const raw = atob(publicKey.replace(/-/g, '+').replace(/_/g, '/'))
          subscription = await manager.subscribe({
            userVisibleOnly: true, applicationServerKey: Uint8Array.from(raw, c => c.charCodeAt(0))
          })
        }
        const state = subscription ? await sync(subscription, !active) : { enabled: false }
        render(state.enabled)
        if (subscription && !state.subscribed) await subscription.unsubscribe()
        message(active ? (tickets ? 'اعلان تیکت‌ها تا پایان این نشست فعال است.' : 'اعلان نمونه‌کارها فعال شد.') :
          'اعلان‌های این بخش روی این دستگاه قطع شدند.')
      } catch {
        message('تغییر اعلان‌ها انجام نشد. اتصال و دسترسی مرورگر را بررسی کنید.')
      } finally { button.disabled = false; button.removeAttribute('aria-busy') }
    }
  }
  function refresh() {
    if (button.disabled || !navigator.onLine) return
    registration.then(connect).catch(() => {
      if (status) status.textContent = 'دریافت وضعیت اعلان‌ها ممکن نشد.'
    })
  }
  window.addEventListener('online', refresh)
  window.addEventListener('pageshow', event => { if (event.persisted) refresh() })
  refresh()
})()
