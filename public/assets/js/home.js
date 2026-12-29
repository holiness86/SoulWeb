/* Homepage enhancements. No jQuery, Bootstrap JS or persistent animation loop. */
(() => {
  'use strict';
  const root = document.documentElement;
  const motion = matchMedia('(prefers-reduced-motion: reduce)');

  const header = document.getElementById('siteHeader');
  const menu = header.querySelector('.nav-switch');
  const nav = document.getElementById('siteNav');
  const services = nav.querySelector('.nav-services');
  const overlay = header.querySelector('.nav-overlay');
  const desktop = matchMedia('(min-width: 72rem)');
  const menuOpen = () => menu.getAttribute('aria-expanded') === 'true';
  let background = [];

  function closeServices() {
    if (services?.open) services.open = false;
  }

  function setMenu(open, restoreFocus = false) {
    if (open === menuOpen()) return;
    menu.setAttribute('aria-expanded', String(open));
    menu.setAttribute('aria-label', open ? 'بستن منوی اصلی' : 'باز کردن منوی اصلی');
    menu.firstElementChild.className = open ? 'bi bi-x-lg' : 'bi bi-list';
    root.classList.toggle('nav-open', open);
    if (open) {
      background = [...document.body.children].filter(element =>
        element !== header && !element.inert && !element.matches('script,style,link'));
      background.forEach(element => { element.inert = true; });
      nav.scrollTop = 0;
      nav.querySelector('a,summary')?.focus({ preventScroll:true });
    } else {
      closeServices();
      background.forEach(element => { element.inert = false; });
      background = [];
      if (restoreFocus) menu.focus({ preventScroll:true });
    }
  }

  menu.addEventListener('click', () => setMenu(!menuOpen(), true));
  document.addEventListener('click', event => {
    const target = event.target;
    if (menu.contains(target)) return;
    if (target === overlay || !header.contains(target)) {
      setMenu(false, true);
      closeServices();
    } else if (target.closest('a')) {
      // Unlock before native fragment navigation or the target cannot receive focus.
      setMenu(false);
      closeServices();
    } else if (!nav.contains(target)) {
      setMenu(false, !target.closest('button'));
      closeServices();
    } else if (!services?.contains(target)) {
      closeServices();
    }
  }, true);

  document.addEventListener('keydown', event => {
    if(event.key==='Tab' && menuOpen()){
      const targets=[menu,...nav.querySelectorAll('a[href],summary')].filter(node=>node.getClientRects().length && !node.closest('[hidden]'));
      const index=targets.indexOf(document.activeElement);
      if(index<0 || (!event.shiftKey && index===targets.length-1) || (event.shiftKey && index===0)){
        event.preventDefault();
        targets[event.shiftKey?targets.length-1:0]?.focus();
      }
      return;
    }
    if (event.key !== 'Escape') return;
    if (menuOpen()) {
      setMenu(false, true);
    } else if (services?.open) {
      closeServices();
      services.querySelector('summary').focus();
    }
  });
  // A blur can also be a scrollbar drag or a tap on empty panel space.
  document.addEventListener('focusin', event => {
    if (services?.open && event.target !== nav && !services.contains(event.target)) closeServices();
  });
  desktop.addEventListener('change', () => {
    const focused = document.activeElement;
    setMenu(false);
    closeServices();
    if (desktop.matches && focused === menu) nav.querySelector('a').focus();
    else if (!desktop.matches && nav.contains(focused)) menu.focus();
    else if (services?.querySelector('.nav-panel')?.contains(focused)) services.querySelector('summary').focus();
  });
  addEventListener('pagehide', () => {
    setMenu(false);
    closeServices();
  });

  const sections = [...nav.querySelectorAll('a[href^="#"]')].map(link => ({
    link, section:document.getElementById(link.hash.slice(1))
  })).filter(entry => entry.section);
  const serviceSection = document.getElementById('services');
  if (sections.length && services && serviceSection) {
    sections.push({ link:services.querySelector('summary'), section:serviceSection });
  }
  let active;
  function updateHeader() {
    if (menuOpen()) return;
    const compact = scrollY > 36;
    if (header.classList.contains('is-compact') !== compact) header.classList.toggle('is-compact', compact);
    if (!sections.length) return;
    const line = header.offsetHeight + Math.min(120, innerHeight * .15);
    const current = sections.find(({section}) => {
      const box = section.getBoundingClientRect();
      return box.top <= line && box.bottom > line;
    }) || sections[0];
    if (active === current) return;
    active = current;
    for (const entry of sections) {
      if (entry === current) entry.link.setAttribute('aria-current', 'location');
      else entry.link.removeAttribute('aria-current');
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
    updateHeader();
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
  addEventListener('pageshow', queueProgress);
  addEventListener('hashchange', queueProgress);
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
