(() => {
  const track = document.getElementById('plan-track')
  if (!track) return
  const tools = track.previousElementSibling
  const nav = track.nextElementSibling
  const [prev, next] = nav.querySelectorAll('button')
  const status = nav.querySelector('[role=status]')
  const sort = tools.querySelector('select')
  const filters = tools.querySelectorAll('[data-group]')
  const original = Array.from(track.children)
  let cards = original
  let category = ''
  tools.hidden = cards.length < 2

  function stride() {
    return cards[0].getBoundingClientRect().width + parseFloat(getComputedStyle(track).columnGap)
  }
  function update() {
    const end = track.scrollWidth - track.clientWidth
    const offset = Math.abs(track.scrollLeft)
    prev.disabled = offset < 2
    next.disabled = offset >= end - 2
    nav.hidden = end < 2
    const width = stride()
    const first = Math.round(offset / width) + 1
    const count = Math.max(1, Math.round(track.clientWidth / width))
    const range = count > 1 ? ' تا ' + Math.min(cards.length, first + count - 1).toLocaleString('fa-IR') : ''
    const label = first.toLocaleString('fa-IR') + range + ' از ' + cards.length.toLocaleString('fa-IR')
    if (status.textContent !== label) status.textContent = label
  }
  function refresh() {
    const direction = Number(sort.value)
    cards = original.filter(card => !category || card.dataset.category === category)
    if (direction) cards.sort((a, b) => {
      const x = a.dataset.price, y = b.dataset.price
      if (!x || !y) return Number(!x) - Number(!y)
      return direction * (Number(x) - Number(y))
    })
    track.replaceChildren(...cards)
    track.scrollLeft = 0
    update()
  }
  filters.forEach(button => button.addEventListener('click', () => {
    category = button.dataset.group
    filters.forEach(item => item.setAttribute('aria-pressed', String(item === button)))
    refresh()
  }))
  sort.addEventListener('change', refresh)
  function move(step) {
    const width = stride()
    const index = Math.round(Math.abs(track.scrollLeft) / width)
    track.scrollTo({ left: -(index + step) * width, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
  }
  prev.addEventListener('click', () => move(-1))
  next.addEventListener('click', () => move(1))
  track.addEventListener('keydown', event => {
    if (event.target !== track || event.altKey || event.metaKey || event.ctrlKey) return
    const steps = { ArrowLeft:1, ArrowRight:-1, Home:-cards.length, End:cards.length }
    if (!Object.hasOwn(steps, event.key)) return
    event.preventDefault()
    move(steps[event.key])
  })
  track.addEventListener('scroll', update, { passive:true })
  window.addEventListener('resize', update)
  update()
})()
