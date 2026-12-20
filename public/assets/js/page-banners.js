document.querySelectorAll('[data-page-banners]').forEach(function (root) {
  var slides = Array.from(root.querySelectorAll('[data-banner-slide]'));
  var controls = root.querySelector('[data-banner-controls]');
  if (slides.length < 2 || !controls) return;
  var active = 0;
  function show(index) {
    active = (index + slides.length) % slides.length;
    slides.forEach(function (slide, i) { slide.hidden = i !== active; });
    root.querySelector('[data-banner-status]').textContent = (active + 1).toLocaleString('fa-IR') + ' / ' + slides.length.toLocaleString('fa-IR');
  }
  root.querySelector('[data-banner-prev]').addEventListener('click', function () { show(active - 1); });
  root.querySelector('[data-banner-next]').addEventListener('click', function () { show(active + 1); });
  controls.addEventListener('keydown', function (event) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    show(active + (event.key === 'ArrowLeft' ? 1 : -1));
  });
  controls.hidden = false;
  show(0);
});
