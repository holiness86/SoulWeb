(() => {
  const script = document.currentScript
  const id = script.dataset.id
  const key = 'sw-analytics-v1'
  const settings = document.querySelector('[data-cookie-settings]')
  const panel = document.querySelector('[data-cookie-panel]')
  let loaded = false
  function read() {
    try { return localStorage.getItem(key) } catch { return null }
  }
  function tag() { window.dataLayer.push(arguments) }
  function apply(choice) {
    panel.hidden = choice === 'allow' || choice === 'deny'
    window['ga-disable-' + id] = choice !== 'allow'
    if (loaded) tag('consent', 'update', {analytics_storage:choice === 'allow' ? 'granted' : 'denied'})
    if (choice !== 'allow') {
      if (choice === 'deny') {
        for (const name of ['_ga', '_ga_' + id.slice(2)]) {
          document.cookie = name + '=; Max-Age=0; Path=/; SameSite=Lax'
        }
      }
      return
    }
    if (loaded) return
    loaded = true
    window.dataLayer = window.dataLayer || []
    tag('consent', 'default', {analytics_storage:'granted', ad_storage:'denied', ad_user_data:'denied', ad_personalization:'denied'})
    tag('js', new Date())
    tag('config', id, {
      cookie_domain:'none', allow_google_signals:false, allow_ad_personalization_signals:false,
      page_location:location.origin + location.pathname, page_referrer:''
    })
    const loader = document.createElement('script')
    loader.async = true
    loader.nonce = script.nonce
    loader.src = 'https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(id)
    document.head.append(loader)
  }
  settings.hidden = false
  settings.onclick = () => {
    panel.hidden = false
    panel.querySelector('button').focus()
  }
  for (const button of panel.querySelectorAll('[data-choice]')) {
    button.onclick = () => {
      const choice = button.dataset.choice
      try { localStorage.setItem(key, choice) } catch {}
      apply(choice)
      settings.focus()
    }
  }
  window.addEventListener('storage', event => {
    if (!event.key || event.key === key) apply(read())
  })
  window.addEventListener('pageshow', event => { if (event.persisted) apply(read()) })
  apply(read())
})()
