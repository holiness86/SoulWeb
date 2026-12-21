(() => {
  if (!location.pathname.startsWith('/sw-admin/')) return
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
    heading.textContent = 'نصب پنل مدیریت سُل وب'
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
  const registration = navigator.serviceWorker.register('/sw-admin/service-worker.js', { scope: '/sw-admin/', updateViaCache: 'none' })
    .then(async reg => {
      if (!reg.active) await navigator.serviceWorker.ready
      return reg
    })
    .catch(error => {
      registrationFailed = true
      console.warn('Service worker registration failed', error)
      return null
    })

  const account = document.querySelector('[data-account]')?.dataset.account
  if (!account || !('PushManager' in window && 'Notification' in window)) return
  const key = 'sw-panel-notifications:' + account
  const pref = document.querySelector('#panelPush')
  const note = document.querySelector('#panelPushNote')
  let syncing = false
  let dialog
  function state(message) {
    if (note) note.textContent = message
    if (pref) pref.textContent = localStorage.getItem(key) === 'on' ? 'قطع اعلان دستگاه' : 'فعال‌سازی اعلان دستگاه'
  }
  async function sync(enable) {
    if (syncing) return
    syncing = true
    if (pref) pref.disabled = true
    try {
      if (enable && Notification.permission !== 'granted') {
        const permission = await Notification.requestPermission()
        if (permission !== 'granted') {
          localStorage.setItem(key, 'off')
          state('برای دریافت اعلان، دسترسی را در تنظیمات مرورگر یا دستگاه فعال کنید.')
          return
        }
      }
      const reg = await registration
      if (!reg) throw Error()
      let subscription = await reg.pushManager.getSubscription()
      if (enable && !subscription) {
        const response = await fetch('/sw-admin/api/push/key')
        if (!response.ok) throw Error()
        const { publicKey } = await response.json()
        const raw = atob(publicKey.replace(/-/g, '+').replace(/_/g, '/'))
        subscription = await reg.pushManager.subscribe({
          userVisibleOnly: true, applicationServerKey: Uint8Array.from(raw, c => c.charCodeAt(0))
        })
      }
      if (subscription) {
        const response = await fetch('/sw-admin/api/push', {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Push': '1' },
          body: JSON.stringify({ enabled: enable, subscription, account })
        })
        if (!response.ok || (await response.json()).enabled !== enable) throw Error()
        if (!enable) await subscription.unsubscribe()
      }
      localStorage.setItem(key, enable ? 'on' : 'off')
      state(enable ? 'اعلان‌های مرتبط با حساب شما فعال است.' : 'اعلان دستگاه قطع است.')
    } catch {
      const message = 'اتصال اعلان‌ها برقرار نشد. اینترنت و مجوز اعلان را بررسی کنید.'
      state(message)
      if (!note && !dialog?.open && !enable) window.alert(message)
      if (dialog?.open) {
        dialog.querySelector('p').textContent = message
        return
      }
    } finally {
      syncing = false
      if (pref) pref.disabled = false
    }
    dialog?.close()
  }
  function launch() {
    const saved = localStorage.getItem(key)
    if (Notification.permission === 'denied') {
      localStorage.removeItem(key)
      state('اجازهٔ اعلان در تنظیمات دستگاه غیرفعال است.')
      return
    }
    if (saved === 'off') return state('اعلان دستگاه قطع است.')
    if (Notification.permission === 'granted' && (standalone || saved === 'on')) return sync(true)
    if (saved === 'on' && Notification.permission !== 'granted') localStorage.removeItem(key)
    if (!standalone || dialog?.open || sessionStorage.getItem(key)) return
    dialog = document.createElement('dialog')
    dialog.className = 'sw-install-help panel-prompt'
    dialog.setAttribute('aria-labelledby', 'panel-prompt-title')
    dialog.innerHTML = '<img src="/sw-admin/icon-192.png?v=4" width="64" height="64" alt=""><h2 id="panel-prompt-title">اعلان‌های پنل را دریافت کنید</h2><p>رویدادهای مربوط به نقش شما و موعد وظایفتان روی این دستگاه نمایش داده می‌شوند.</p><button class="sw-install" type="button">اجازهٔ اعلان</button> <button class="btn-ghost-sm" type="button">فعلاً نه</button>'
    dialog.querySelector('button').onclick = () => sync(true).then(() => {
      if (Notification.permission !== 'granted') dialog.close()
    })
    dialog.lastElementChild.onclick = () => dialog.close()
    dialog.onclose = () => { sessionStorage.setItem(key, 'later'); dialog.remove() }
    document.body.append(dialog)
    dialog.showModal()
  }
  if (pref && (!ios || standalone)) {
    pref.hidden = false
    pref.onclick = () => {
      if (Notification.permission === 'denied') return window.alert('ابتدا مجوز اعلان را در تنظیمات دستگاه فعال کنید.')
      return sync(localStorage.getItem(key) !== 'on' || Notification.permission !== 'granted')
    }
  }
  launch()
  mode.addEventListener?.('change', launch)
  window.addEventListener('online', launch)
})()
