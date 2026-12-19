(() => {
  if (!window.isSecureContext || !('serviceWorker' in navigator)) return
  const registration = navigator.serviceWorker.register('/service-worker.js', { updateViaCache: 'none' })
    .then(() => navigator.serviceWorker.ready).catch(() => null)
  const controls = document.querySelector('[data-pwa]')
  if (!controls) return
  const topic = controls.dataset.pwa
  const tickets = topic === 'tickets'
  const button = controls.querySelector('[data-push]')
  const install = controls.querySelector('[data-install]')
  const status = controls.querySelector('[role=status]')
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  const standalone = navigator.standalone || matchMedia('(display-mode: standalone)').matches

  if (install && !standalone) {
    window.addEventListener('beforeinstallprompt', event => {
      event.preventDefault()
      install.hidden = false
      install.onclick = async () => {
        install.hidden = true
        await event.prompt()
      }
    })
    window.addEventListener('appinstalled', () => { install.hidden = true })
    if (ios) {
      install.hidden = false
      install.onclick = () => { status.textContent = 'از منوی اشتراک‌گذاری، افزودن به صفحهٔ اصلی (Add to Home Screen) را انتخاب کنید و برنامه را از آنجا باز کنید.' }
    }
  }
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
      } finally { button.disabled = false }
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
