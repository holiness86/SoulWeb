(() => {
  const panel = document.querySelector('[data-share]')
  const url = document.querySelector('link[rel="canonical"]').href
  const title = document.querySelector('.reading h1').textContent.trim()
  const status = panel.querySelector('[role="status"]')
  const field = panel.querySelector('input')
  const native = panel.querySelector('[data-native]')
  const links = [
    ['تلگرام', 'https://t.me/share/url', { url, text: title }],
    ['واتساپ', 'https://wa.me/', { text: title + '\n' + url }],
    ['LinkedIn', 'https://www.linkedin.com/sharing/share-offsite/', { url }],
    ['X', 'https://twitter.com/intent/tweet', { url, text: title }],
    ['ایمیل', 'mailto:', { subject: title, body: url }]
  ]
  for (const [label, base, params] of links) {
    const link = document.createElement('a')
    link.href = base + '?' + new URLSearchParams(params).toString().replaceAll('+', '%20')
    link.textContent = label
    link.className = 'home-button home-button--outline'
    if (base !== 'mailto:') {
      link.target = '_blank'
      link.rel = 'noopener noreferrer'
    }
    native.parentElement.append(link)
  }
  panel.hidden = false
  function selectLink() {
    field.value = url
    field.hidden = false
    field.focus()
    field.select()
    status.textContent = 'لینک انتخاب‌شده را کپی کنید.'
  }
  panel.querySelector('[data-copy]').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(url)
      field.hidden = true
      status.textContent = 'لینک مقاله کپی شد.'
    } catch { selectLink() }
  })
  if (navigator.share) {
    native.hidden = false
    native.addEventListener('click', async () => {
      try { await navigator.share({ title, url }) }
      catch (error) { if (error.name !== 'AbortError') selectLink() }
    })
  }

  const nav = document.querySelector('.blog-guide nav')
  const headings = [...document.querySelectorAll('.article-body h2')].filter(h => h.textContent.trim())
  if (headings.length < 2) return
  headings.forEach((heading, index) => {
    heading.id ||= 'article-section-' + (index + 1)
    heading.tabIndex = -1
    const item = document.createElement('li')
    const link = document.createElement('a')
    link.href = '#' + heading.id
    link.textContent = heading.textContent.trim()
    item.append(link)
    nav.querySelector('ol').append(item)
  })
  nav.querySelector('details').open = matchMedia('(min-width: 992px)').matches
  nav.hidden = false
})()
