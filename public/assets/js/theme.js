(() => {
  'use strict';
  const key = 'sol-theme';
  const root = document.documentElement;
  const system = matchMedia('(prefers-color-scheme: dark)');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const toggle = document.getElementById('themeToggle');
  const meta = document.querySelector('meta[name="theme-color"]');
  const options = document.querySelectorAll('[data-theme-mode]');
  let mode = preference();
  let timer;

  function preference() {
    try {
      const saved = localStorage.getItem(key);
      if (saved === 'light' || saved === 'dark') return saved;
    } catch {}
    return 'auto';
  }

  function render(animate = false) {
    const theme = mode === 'auto' ? (system.matches ? 'dark' : 'light') : mode;
    if (animate && !motion.matches && theme !== root.dataset.bsTheme) {
      root.classList.add('theme-changing');
      clearTimeout(timer);
      timer = setTimeout(() => root.classList.remove('theme-changing'), 320);
    }
    root.dataset.bsTheme = theme;
    root.style.colorScheme = theme;
    meta.content = getComputedStyle(root).getPropertyValue('--color-bg').trim();
    if (toggle) {
      toggle.title = theme === 'dark' ? 'تغییر به تم روشن' : 'تغییر به تم تاریک';
      toggle.setAttribute('aria-label', toggle.title);
    }
    options.forEach(button => {
      const selected = button.dataset.themeMode === mode;
      button.classList.toggle('on', selected);
      button.setAttribute('aria-checked', String(selected));
    });
    // The PDF renderer has no access to the browser’s localStorage.
    try {
      document.cookie = 'sol-pdf-theme=' + theme + '; Path=/sw-admin/invoices; SameSite=Lax' +
        (location.protocol === 'https:' ? '; Secure' : '');
    } catch {}
  }

  function set(value) {
    mode = value === 'light' || value === 'dark' ? value : 'auto';
    try {
      if (mode === 'auto') localStorage.removeItem(key);
      else localStorage.setItem(key, mode);
    } catch {}
    render(true);
  }

  window.SoulTheme = { set };
  toggle?.addEventListener('click', () => set(root.dataset.bsTheme === 'dark' ? 'light' : 'dark'));
  system.addEventListener('change', () => { if (mode === 'auto') render(true); });
  window.addEventListener('storage', event => {
    if (event.key === key || event.key === null) {
      mode = preference();
      render(true);
    }
  });
  window.addEventListener('pageshow', event => {
    if (event.persisted) {
      mode = preference();
      render();
    }
  });
  render();
})();
