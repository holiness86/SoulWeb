/* Homepage enhancements. No jQuery, Bootstrap JS or persistent animation loop. */
(() => {
  'use strict';
  const root = document.documentElement;
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const pointer = matchMedia('(hover: hover) and (pointer: fine)');
  const themeButton = document.getElementById('themeToggle');
  const systemTheme = matchMedia('(prefers-color-scheme: dark)');

  function syncTheme(theme) {
    root.dataset.bsTheme = theme;
    themeButton.setAttribute('aria-pressed', String(theme === 'dark'));
    themeButton.setAttribute('aria-label', theme === 'dark' ? 'فعال کردن تم روشن' : 'فعال کردن تم تاریک');
    themeButton.querySelector('i').className = theme === 'dark' ? 'bi bi-sun' : 'bi bi-moon-stars';
  }
  syncTheme(root.dataset.bsTheme);
  themeButton.addEventListener('click', () => {
    const theme = root.dataset.bsTheme === 'dark' ? 'light' : 'dark';
    syncTheme(theme);
    try { localStorage.setItem('sol-theme', theme); } catch (_) { /* Private browsing can disable storage. */ }
  });
  systemTheme.addEventListener('change', event => {
    try { if (!localStorage.getItem('sol-theme')) syncTheme(event.matches ? 'dark' : 'light'); } catch (_) {}
  });
  window.addEventListener('storage', event => {
    if (event.key === 'sol-theme') syncTheme(event.newValue === 'dark' || event.newValue === 'light' ? event.newValue : (systemTheme.matches ? 'dark' : 'light'));
  });

  // Native details remains usable even when this script is unavailable.
  const menu = document.querySelector('.mobile-menu');
  const summary = menu.querySelector('summary');
  function closeMenu(restoreFocus = false) {
    if (!menu.open) return;
    menu.open = false;
    if (restoreFocus) summary.focus();
  }
  document.addEventListener('click', event => {
    if (!menu.contains(event.target) || event.target.closest('.mobile-menu a')) closeMenu();
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') closeMenu(true);
  });
  menu.addEventListener('focusout', () => {
    requestAnimationFrame(() => { if (!menu.contains(document.activeElement)) closeMenu(); });
  });
  matchMedia('(min-width: 992px)').addEventListener('change', event => {
    if (event.matches) closeMenu();
  });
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
      document.getElementById('filter-status').textContent = `${count.toLocaleString('fa-IR')} پروژه در دستهٔ ${button.textContent} نمایش داده می‌شود.`;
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
    new IntersectionObserver(entries => {
      art.classList.toggle('is-in-view', entries[0].isIntersecting && !motion.matches);
    }).observe(art);
  }
  motion.addEventListener('change', () => {
    if (motion.matches) {
      document.querySelectorAll('.reveal-enter').forEach(element => element.classList.remove('reveal-enter'));
      art.classList.remove('is-in-view');
    }
  });

  // Only one frame is scheduled for a batch of scroll/resize events.
  const progress = document.querySelector('.scroll-progress');
  let scrollFrame = 0;
  function updateProgress() {
    scrollFrame = 0;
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

  // The CSS cursor always works independently. This halo is purely decorative.
  const halo = document.createElement('div');
  halo.className = 'cursor-halo';
  halo.setAttribute('aria-hidden', 'true');
  document.body.append(halo);
  let cursorFrame = 0;
  let x = 0;
  let y = 0;
  let interactive = false;
  function hideHalo() {
    cancelAnimationFrame(cursorFrame);
    cursorFrame = 0;
    halo.classList.remove('is-visible', 'is-pressed');
  }
  document.addEventListener('pointermove', event => {
    if (!pointer.matches || motion.matches || event.pointerType !== 'mouse') return hideHalo();
    // Leave selection and form entry completely unobstructed.
    if (event.target.closest('p,h1,h2,h3,blockquote,input,textarea,[contenteditable="true"]') || event.buttons) return hideHalo();
    x = event.clientX;
    y = event.clientY;
    interactive = !!event.target.closest('a,button,summary');
    if (!cursorFrame) cursorFrame = requestAnimationFrame(() => {
      cursorFrame = 0;
      halo.style.transform = `translate3d(${x}px,${y}px,0) scale(${interactive ? 1.35 : 1})`;
      halo.classList.add('is-visible');
    });
  }, { passive: true });
  document.addEventListener('pointerdown', hideHalo, { passive: true });
  document.addEventListener('pointerleave', hideHalo);
  document.addEventListener('keydown', hideHalo);
  addEventListener('blur', hideHalo);
  document.addEventListener('visibilitychange', () => { if (document.hidden) hideHalo(); });
  pointer.addEventListener('change', hideHalo);
  motion.addEventListener('change', hideHalo);
})();
