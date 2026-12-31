(() => {
  const root = document.querySelector('.media-home')
  const get = selector => root.querySelector(selector)
  const library = get('#library')
  const grid = get('#mediaGrid')
  const query = get('#media-query')
  const info = get('#media-info')
  const pager = get('.library-pages')
  const editor = get('.media-editor')
  const form = get('#media-edit')
  const feedback = get('[data-feedback]')
  const address = get('#file-url')
  const name = item => item.originalName || item.filename
  const isVideo = item => item.mimeType === 'video/mp4'
  const fa = n => n.toLocaleString('fa-IR')
  let page = 1, request, timer, selected, initialValues, saving = false
  function edit(item) {
    selected = item
    const img = get('#media-preview')
    const video = get('#media-video-preview')
    img.hidden = isVideo(item)
    video.hidden = !isVideo(item)
    if (isVideo(item)) {
      img.removeAttribute('src')
      video.src = item.url
      video.setAttribute('aria-label', item.alt || item.title || 'پیش نمایش ویدیو')
    } else {
      video.pause()
      video.removeAttribute('src')
      img.src = item.url
      img.alt = item.alt || ''
    }
    const link = get('#media-download')
    link.href = item.url
    link.download = name(item)
    address.value = link.href
    get('#file-details').textContent = [item.mimeType, fa(Math.ceil(item.size / 1024)) + ' کیلوبایت',
      item.createdAt && new Date(item.createdAt).toLocaleDateString('fa-IR')].filter(Boolean).join(' · ')
    for (const field of form.querySelectorAll('[name]')) {
      field.value = field.name === 'originalName' ? name(item) : item[field.name] || ''
    }
    if (get('#media-delete')) get('#media-delete').action = '/sw-admin/media/' + item._id + '/delete'
    feedback.textContent = ''
    initialValues = new URLSearchParams(new FormData(form)).toString()
    editor.showModal()
  }
  function tile(item) {
    const button = get('#media-tile').content.firstElementChild.cloneNode(true)
    button.dataset.id = item._id
    const thumb = button.querySelector('img')
    if (isVideo(item)) {
      const video = document.createElement('video')
      video.src = item.url
      video.preload = 'metadata'
      video.muted = true
      video.playsInline = true
      video.className = 'media-video-thumb'
      video.setAttribute('aria-label', item.title || 'پیش نمایش ویدیو')
      thumb.replaceWith(video)
    } else thumb.src = item.url
    button.querySelector('strong').textContent = item.title || name(item)
    button.querySelector('small').textContent = item.title ? name(item) : item.mimeType
    button.onclick = () => edit(item)
    return button
  }
  async function load(target = 1) {
    request?.abort()
    const controller = new AbortController()
    request = controller
    grid.setAttribute('aria-busy', 'true')
    info.textContent = 'در حال دریافت رسانه‌ها…'
    get('#media-retry').hidden = true
    try {
      const term = query.value.trim()
      const params = new URLSearchParams({ page: target, q: term, kind: 'all' })
      const response = await fetch('/sw-admin/api/media?' + params, { signal: controller.signal })
      if (response.redirected) return location.assign(response.url)
      if (!response.ok) throw Error()
      const result = await response.json()
      if (controller.signal.aborted) return
      page = result.page
      grid.replaceChildren(...result.items.map(tile))
      info.textContent = result.total ? fa(result.total) + ' فایل' : term ? 'رسانه‌ای پیدا نشد.' : 'هنوز فایلی بارگذاری نشده است.'
      if (!term) get('#media-total').textContent = fa(result.total) + ' فایل'
      pager.hidden = result.pages <= 1
      pager.querySelector('span').textContent = fa(page) + ' از ' + fa(result.pages)
      get('#prev-media').disabled = page === 1
      get('#next-media').disabled = page === result.pages
    } catch (error) {
      if (controller.signal.aborted) return
      info.textContent = 'رسانه‌ها بارگذاری نشدند.'
      get('#media-retry').hidden = false
      get('#media-retry').onclick = () => load(target)
    } finally {
      if (!controller.signal.aborted) grid.removeAttribute('aria-busy')
    }
  }
  load()
  query.oninput = () => {
    clearTimeout(timer)
    request?.abort()
    timer = setTimeout(() => load(), 220)
  }
  for (const [id, delta] of [['#prev-media', -1], ['#next-media', 1]]) {
    get(id).onclick = async () => {
      await load(page + delta)
      library.scrollIntoView({ block: 'start' })
    }
  }
  async function dismiss() {
    if (saving) return
    const dirty = initialValues !== new URLSearchParams(new FormData(form)).toString()
    if (!dirty || await SW.confirm({ title: 'تغییرات ذخیره‌نشده', text: 'تغییرات ذخیره نشده‌اند. بدون ذخیره خارج می‌شوید؟', ok: 'خروج بدون ذخیره' })) editor.close()
  }
  get('[data-dismiss]').onclick = dismiss
  editor.oncancel = event => { event.preventDefault(); dismiss() }
  get('#copy-media').onclick = async () => {
    try {
      await navigator.clipboard.writeText(address.value)
      feedback.textContent = 'نشانی کپی شد.'
    } catch {
      address.select()
      feedback.textContent = 'نشانی را کپی کنید.'
    }
  }
  if (root.dataset.edit !== 'true') return
  get('#manage-images').onclick = () => SWMedia.open('media', null, edit, 1)
  get('#manage-videos').onclick = () => SWMedia.open('blogVideo', null, edit, 1)
  editor.addEventListener('close', () => { const video = get('#media-video-preview'); video.pause(); video.removeAttribute('src') })
  document.addEventListener('media-uploaded', () => {
    query.value = ''
    page = 1
    load()
  })
  document.addEventListener('media-upload-undone', () => load(page))
  form.onsubmit = async event => {
    event.preventDefault()
    if (saving || !selected) return
    if (!await SW.confirm({ title: 'ذخیرهٔ اطلاعات رسانه', text: 'تغییرات ' + name(selected) + ' ذخیره شود؟', ok: 'ذخیره', danger: false })) return
    saving = true
    const data = Object.fromEntries(new FormData(form))
    data.updatedAt = selected.updatedAt
    editor.querySelectorAll('button').forEach(button => { button.disabled = true })
    form.querySelector('fieldset').disabled = true
    feedback.textContent = 'در حال ذخیره…'
    try {
      const response = await SW.mutation('/sw-admin/api/media/' + selected._id, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data)
      })
      const result = await response.json()
      if (!response.ok) throw Error(result.message || 'تغییرات ذخیره نشد.')
      editor.close()
      await load(page)
      grid.querySelector('[data-id="' + result._id + '"]')?.focus({ preventScroll: true })
    } catch (error) {
      feedback.textContent = error.message
    } finally {
      saving = false
      form.querySelector('fieldset').disabled = false
      editor.querySelectorAll('button').forEach(button => { button.disabled = false })
    }
  }
})()
