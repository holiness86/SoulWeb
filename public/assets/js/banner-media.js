(() => {
  const button = document.querySelector('#bannerPicker')
  if (!button || !window.SWMedia) return
  const form = button.closest('form')
  const preview = document.querySelector('#bannerPreview')
  const submit = form.querySelector('button[type=submit]')
  const chosen = new Map()
  function render() {
    preview.replaceChildren()
    for (const [id, item] of chosen) {
      const card = document.createElement('article')
      card.className = 'site-banner-card'
      const image = document.createElement('img')
      image.src = item.url
      image.alt = item.alt || 'پیش نمایش بنر'
      const name = document.createElement('p')
      name.textContent = item.title || item.originalName || item.filename
      const input = document.createElement('input')
      input.type = 'hidden'
      input.name = 'mediaIds'
      input.value = id
      const remove = document.createElement('button')
      remove.type = 'button'
      remove.className = 'btn-danger-sm'
      remove.textContent = 'حذف از انتخاب'
      remove.addEventListener('click', () => { chosen.delete(id); render(); button.focus() })
      card.append(image, name, input, remove)
      preview.append(card)
    }
    button.disabled = chosen.size >= 10
    submit.disabled = chosen.size === 0
  }
  button.addEventListener('click', () => {
    if (chosen.size >= 10) return
    window.SWMedia.open('banners', null, item => {
      if (item?._id && !chosen.has(item._id)) chosen.set(item._id, item)
      render()
      if (!button.disabled) button.focus()
      else submit.focus()
    })
  })
  document.addEventListener('media-upload-undone', e => {
    if (chosen.delete(e.detail?._id)) render()
  })
  render()
})()
