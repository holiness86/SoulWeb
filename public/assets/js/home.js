/* Homepage enhancements. No jQuery, Bootstrap JS or persistent animation loop. */
(() => {
  'use strict';
  const root = document.documentElement;
  const motion = matchMedia('(prefers-reduced-motion: reduce)');

  const header = document.querySelector('#siteHeader');
  const menu = header.querySelector('.nav-switch');
  const nav = header.querySelector('#siteNav');
  const services = nav.querySelector('details');
  const compact = matchMedia('(max-width: 67.99rem)');
  function setOpen(open) {
    menu.setAttribute('aria-expanded', String(open));
    menu.firstElementChild.className = open ? 'bi bi-x-lg' : 'bi bi-list';
    if (!open && services) services.open = false;
  }
  menu.hidden = false;
  header.classList.add('enhanced');
  menu.addEventListener('click', () => setOpen(menu.getAttribute('aria-expanded') !== 'true'));
  document.addEventListener('click', event => {
    if (!header.contains(event.target) || event.target.closest('a')) setOpen(false);
    else if (services && !services.contains(event.target)) services.open = false;
  });
  header.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    if (services?.open) {
      services.open = false;
      services.querySelector('summary').focus();
    } else if (compact.matches) {
      setOpen(false);
      menu.focus();
    }
  });
  header.addEventListener('focusout', () => requestAnimationFrame(() => {
    if (!header.contains(document.activeElement)) setOpen(false);
    else if (services && !services.contains(document.activeElement)) services.open = false;
  }));
  compact.addEventListener('change', () => setOpen(false));
  const anchors = [...nav.querySelectorAll('a[href^="#"]')];
  function markSection(hash = location.hash) {
    const current = anchors.find(a => a.hash === hash) || anchors[0];
    anchors.forEach(a => {
      if (a === current) a.setAttribute('aria-current', 'location');
      else a.removeAttribute('aria-current');
    });
  }
  markSection();
  addEventListener('hashchange', () => markSection());
  if (anchors.length && 'IntersectionObserver' in window) {
    const sections = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting) markSection('#' + entry.target.id);
      }
    }, { rootMargin: '-84px 0px -40% 0px' });
    for (const a of anchors) {
      const section = document.getElementById(a.hash.slice(1));
      if (section) sections.observe(section);
    }
  }
  // Preserve native anchor navigation, URL fragments and modifier-key behavior.
  document.querySelectorAll('a[href^="#"]').forEach(link => {
    link.addEventListener('click', event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      const target = document.getElementById(link.hash.slice(1));
      if (!target) return;
      target.setAttribute('tabindex', '-1');
      target.focus({ preventScroll: true });
    });
  });

  const filters = document.querySelector('.portfolio-filters');
  if (filters) {
    const projects = [...document.querySelectorAll('[data-category]')];
    filters.hidden = false;
    filters.addEventListener('click', event => {
      const button = event.target.closest('[data-filter]');
      if (!button || !filters.contains(button)) return;
      const filter = button.dataset.filter;
      filters.querySelectorAll('button').forEach(item => item.setAttribute('aria-pressed', String(item === button)));
      let count = 0;
      projects.forEach(item => {
        item.hidden = filter !== 'all' && item.dataset.category !== filter;
        if (!item.hidden) count++;
      });
      document.getElementById('filter-empty').hidden = count !== 0;
      document.getElementById('filter-status').textContent = `${count.toLocaleString('fa-IR')} پروژه در «${button.textContent}»`;
    });
  }

  // Each reveal is finite; elements are never hidden while waiting for JS.
  let revealObserver;
  const art = document.querySelector('.hero-art');
  if ('IntersectionObserver' in window) {
    revealObserver = new IntersectionObserver(entries => {
      entries.forEach(entry => {
        if (!entry.isIntersecting) return;
        if (!motion.matches) entry.target.classList.add('reveal-enter');
        revealObserver.unobserve(entry.target);
      });
    }, { threshold: .08 });
    document.querySelectorAll('[data-reveal]').forEach(element => {
      revealObserver.observe(element);
      element.addEventListener('animationend', () => element.classList.remove('reveal-enter'), { once: true });
    });
    if (art) new IntersectionObserver(entries => {
      art.classList.toggle('is-in-view', entries[0].isIntersecting && !motion.matches);
    }).observe(art);
  }
  motion.addEventListener('change', () => {
    if (motion.matches) {
      document.querySelectorAll('.reveal-enter').forEach(element => element.classList.remove('reveal-enter'));
      art?.classList.remove('is-in-view');
    }
  });

  // Only one frame is scheduled for a batch of scroll/resize events.
  document.querySelector('[data-reload]')?.addEventListener('click', () => location.reload());
  const back = document.querySelector('.back-to-top');
  const progress = document.querySelector('.scroll-progress');
  let scrollFrame = 0;
  function updateProgress() {
    scrollFrame = 0;
    header.classList.toggle('is-compact', scrollY > 36);
    back.hidden = scrollY < innerHeight;
    const range = root.scrollHeight - innerHeight;
    progress.style.transform = `scaleX(${range > 0 ? Math.max(0, Math.min(1, scrollY / range)) : 0})`;
  }
  function queueProgress() {
    if (!scrollFrame) scrollFrame = requestAnimationFrame(updateProgress);
  }
  addEventListener('scroll', queueProgress, { passive: true });
  addEventListener('resize', queueProgress, { passive: true });
  addEventListener('load', queueProgress);
  updateProgress();

  function imageFallback(image) {
    if (!(image instanceof HTMLImageElement) || !image.closest('.project-image,.team-avatar')) return;
    if (image.hidden) return;
    image.hidden = true;
    const fallback = document.createElement('i');
    fallback.className = 'bi bi-image';
    fallback.setAttribute('aria-hidden', 'true');
    image.after(fallback);
  }
  document.addEventListener('error', event => imageFallback(event.target), true);
  document.querySelectorAll('.project-image img,.team-avatar img').forEach(image => {
    if (image.complete && !image.naturalWidth) imageFallback(image);
  });
})();
