/* admin.js — رفتار پنل مدیریت سُل وب (/sw-admin). بدون وابستگی (jQuery/Bootstrap فقط برای بخش‌های دیگر صفحات).
   ۱) Shell: تم  · Sidebar (جمع‌شدن/Drawer + سوایپ) · منوی کاربر · تمام‌صفحه · Modal (+Bottom-sheet) · شمارنده‌ها
   ۲) SW.island/toast/loading (Dynamic Island) · SW.confirm · اعلان‌های زنده · جستجوی سریع (Ctrl/⌘+K) · آفلاین/آنلاین
   ۳) ابزارها: SW.table · SW.validate · SW.csv · SW.fmt · SW.h · data-sw-confirm · data-validate · دسترس‌پذیری
   اصل کارایی: فقط کلاس‌ها/transform تغییر می‌کنند؛ listenerها delegated؛ polling فقط وقتی تب دیده می‌شود. */
(function () {
  'use strict';
  var d = document, body = d.body, root = d.documentElement;
  var reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  var isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  function $(s, c) { return (c || d).querySelector(s); }
  function $$(s, c) { return Array.prototype.slice.call((c || d).querySelectorAll(s)); }
  function store(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (_) {} return null; }
  function el(tag, cls, txt) { var e = d.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; }
  function raf2(fn) { requestAnimationFrame(function () { requestAnimationFrame(fn); }); }
  function haptic(t) { try { if (store('sw-haptic') === 'off') return; if (navigator.vibrate) navigator.vibrate(t === 'error' ? [14, 40, 14] : t === 'success' ? 10 : 6); } catch (_) {} }
  const numberFormat = new Intl.NumberFormat('fa-IR');
  var fa = function (n) { return numberFormat.format(Number(n)); };
  var mobile = function () { return matchMedia('(max-width:991.98px)').matches; };
  function norm(s) { return String(s == null ? '' : s).replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/[۰-۹]/g, function (c) { return '۰۱۲۳۴۵۶۷۸۹'.indexOf(c); }).replace(/[٠-٩]/g, function (c) { return '٠١٢٣٤٥٦٧٨٩'.indexOf(c); }).toLowerCase(); }

  /* ═══════════ Sidebar: دسکتاپ = جمع/باز (ذخیره می‌شود)، موبایل = Drawer با سوایپ ═══════════ */
  if (!mobile() && store('sw-sidebar') === 'collapsed') body.classList.add('sidebar-collapsed');
  var overlay = $('#sidebarOverlay');
  if (!overlay && $('.sidebar')) { overlay = el('div', 'sidebar-overlay'); overlay.id = 'sidebarOverlay'; body.appendChild(overlay); }
  function syncNav() {
    var t = $('#sidebarToggle');
    if (t) t.setAttribute('aria-expanded', mobile() ? String(body.classList.contains('sidebar-open')) : String(!body.classList.contains('sidebar-collapsed')));
    var collapsed = body.classList.contains('sidebar-collapsed') && !mobile();
    $$('.nav-item-sol').forEach(function (a) {
      var tx = $('.nav-text', a); if (!tx) return;
      if (collapsed) a.setAttribute('title', tx.textContent.trim()); else a.removeAttribute('title');
    });
  }
  function closeDrawer() { body.classList.remove('sidebar-open'); syncNav(); }

  var tg = { a: false }, sb, SW_W = 264;
  d.addEventListener('touchstart', function (e) {
    if (!mobile() || e.touches.length !== 1) return;
    var t = e.touches[0], open = body.classList.contains('sidebar-open');
    if (open ? !e.target.closest('.sidebar') : t.clientX < innerWidth - 24) return;   // باز: فقط روی خود سایدبار · بسته: فقط لبه‌ی راست
    tg = { a: true, open: open, x: t.clientX, y: t.clientY, dx: 0, t: Date.now(), lock: null };
  }, { passive: true });
  d.addEventListener('touchmove', function (e) {
    if (!tg.a) return;
    var t = e.touches[0], dx = t.clientX - tg.x, dy = t.clientY - tg.y;
    if (tg.lock === null) {
      if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
      tg.lock = Math.abs(dx) > Math.abs(dy) * 1.2;
      if (!tg.lock) { tg.a = false; return; }
      sb = $('.sidebar'); SW_W = sb.offsetWidth; body.classList.add('sidebar-dragging');
    }
    tg.dx = dx;
    var p = tg.open ? Math.max(0, Math.min(SW_W, dx)) : Math.max(0, Math.min(SW_W, SW_W + dx));
    sb.style.transform = 'translateX(' + p + 'px)';
    if (overlay) overlay.style.opacity = String(1 - p / SW_W);
  }, { passive: true });
  function endDrag() {
    if (!tg.a) return;
    var wasLocked = tg.lock; tg.a = false;
    if (!wasLocked) return;
    var v = tg.dx / Math.max(1, Date.now() - tg.t);
    var openIt = tg.open ? !(tg.dx > SW_W * .3 || v > .6) : (tg.dx < -SW_W * .3 || v < -.6);
    body.classList.remove('sidebar-dragging'); sb.style.transform = ''; if (overlay) overlay.style.opacity = '';
    body.classList.toggle('sidebar-open', openIt); syncNav();
  }
  d.addEventListener('touchend', endDrag, { passive: true });
  d.addEventListener('touchcancel', endDrag, { passive: true });

  /* ═══════════ منوی کاربر (Drop-up) — capture تا اسکریپت inline قدیمی پارشیال دوباره toggle نکند ═══════════ */
  var dd = $('#userDropdown'), ddTr = $('#userDropdownTrigger'), ddMenu = $('#userDropdownMenu');
  function setMenu(o) { if (!dd) return; dd.classList.toggle('open', o); ddTr.setAttribute('aria-expanded', String(o)); }
  d.addEventListener('click', function (e) {
    if (!dd) return;
    if (e.target.closest('#userDropdownTrigger')) { e.stopImmediatePropagation(); setMenu(!dd.classList.contains('open')); return; }
    if (!dd.contains(e.target) || e.target.closest('.user-dropdown-item')) setMenu(false);
  }, true);
  d.addEventListener('keydown', function (e) {
    if (!dd) return;
    var open = dd.classList.contains('open');
    if (e.key === 'Escape' && open) { setMenu(false); ddTr.focus(); }
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && (open || e.target === ddTr)) {
      e.preventDefault(); if (!open) setMenu(true);
      var it = $$('.user-dropdown-item', ddMenu), i = it.indexOf(d.activeElement);
      (it[(i + (e.key === 'ArrowDown' ? 1 : -1) + it.length) % it.length] || it[0]).focus();
    }
  });

  /* ═══════════ کلیک‌های سراسری: تم · سایدبار · تمام‌صفحه ═══════════ */
  d.addEventListener('click', function (e) {
    if (e.target.closest('#sidebarToggle')) {
      if (mobile()) body.classList.toggle('sidebar-open');
      else { body.classList.toggle('sidebar-collapsed'); var collapsed=body.classList.contains('sidebar-collapsed'); store('sw-sidebar', collapsed ? 'collapsed' : 'open'); d.dispatchEvent(new CustomEvent('sw-sidebar-pref-change',{detail:collapsed})); }
      syncNav();
    } else if (e.target.closest('#sidebarOverlay') || (mobile() && e.target.closest('.nav-item-sol'))) closeDrawer();
    if (e.target.closest('#fullscreenBtn')) { if (!d.fullscreenElement) root.requestFullscreen && root.requestFullscreen(); else d.exitFullscreen && d.exitFullscreen(); }
  });
  d.addEventListener('keydown', function (e) { if (e.key === 'Escape' && body.classList.contains('sidebar-open')) closeDrawer(); });
  addEventListener('resize', function () { if (!mobile()) body.classList.remove('sidebar-open'); syncNav(); });
  d.addEventListener('sw-sidebar-pref-change', function(e){ if(!mobile())body.classList.toggle('sidebar-collapsed',!!e.detail); syncNav(); });

  /* ═══════════ Modal: [data-modal-open="id"] / [data-modal-close] / openModal(id) / closeModal(id) ═══════════ */
  var MODAL_CLS = ['active', 'show', 'open'];
  function isOpen(m) { return MODAL_CLS.some(function (c) { return m.classList.contains(c); }); }
  function openModal(id) { var m = d.getElementById(id); if (!m) return; m.classList.add('active'); body.style.overflow = 'hidden'; }
  function closeModal(id) {
    var m = typeof id === 'string' ? d.getElementById(id) : id; if (!m) return;
    MODAL_CLS.forEach(function (c) { m.classList.remove(c); });
    if (!$$('.modal-overlay').some(isOpen)) body.style.overflow = '';
  }
  window.openModal = openModal; window.closeModal = closeModal;
  d.addEventListener('click', function (e) {
    var o = e.target.closest('[data-modal-open]');
    if (o) {
      e.preventDefault();
      var m = d.getElementById(o.getAttribute('data-modal-open'));
      if (m) {   // مبدأ انیمیشن = مرکز دکمه‌ی کلیک‌شده
        var r = o.getBoundingClientRect();
        m.style.setProperty('--sw-ox', Math.round(r.left + r.width / 2 - innerWidth / 2) + 'px');
        m.style.setProperty('--sw-oy', Math.round(r.top + r.height / 2 - innerHeight / 2) + 'px');
        m.__swTrigger = o;
      }
      openModal(o.getAttribute('data-modal-open')); return;
    }
    var c = e.target.closest('[data-modal-close]');
    if (c) { closeModal(c.closest('.modal-overlay')); return; }
    if (e.target.classList && e.target.classList.contains('modal-overlay')) closeModal(e.target);
  });

  // Bottom-sheet موبایل: کشیدن هدر/دستگیره به پایین = بستن
  (function () {
    var s = null;
    d.addEventListener('pointerdown', function (e) {
      if (e.pointerType !== 'touch' || !matchMedia('(max-width:767.98px)').matches || e.target.closest('button,a,input,select,textarea,label')) return;
      var box = e.target.closest('.modal-overlay[data-modal-kind="entry"] .modal-box'); if (!box) return;
      var r = box.getBoundingClientRect();
      if (!(e.target.closest('.modal-head') || e.clientY - r.top < 36)) return;
      s = { box: box, y: e.clientY, dy: 0, t: Date.now(), pointerId:e.pointerId };
    });
    d.addEventListener('pointermove', function (e) {
      if (!s || e.pointerId!==s.pointerId) return;
      s.dy = Math.max(0, e.clientY - s.y);
      if (s.dy > 4) { s.box.classList.add('dragging'); s.box.style.transform = 'translateY(' + s.dy + 'px)'; }
    });
    function end(e) {
      if (!s || e.pointerId!==s.pointerId) return;
      var box = s.box, dy = s.dy, v = dy / Math.max(1, Date.now() - s.t); s = null;
      box.classList.remove('dragging'); box.style.transform = '';
      if (e.type==='pointerup' && (dy > 110 || v > .7)) closeModal(box.closest('.modal-overlay'));
    }
    d.addEventListener('pointerup', end); d.addEventListener('pointercancel', end);
  })();

  /* دسترس‌پذیری modalها: role/aria، فوکوس اولیه، Esc، focus trap، بازگشت فوکوس */
  function modalFocusable(m) {
    return $$('a[href],button,input:not([type=hidden]),select,textarea,[tabindex]', m).filter(function (f) {
      return !f.disabled && f.tabIndex >= 0 && !f.closest('[hidden],[inert],[aria-hidden="true"]') && f.getClientRects().length > 0;
    });
  }
  function watchModals() {
    $$('.modal-overlay').forEach(function (m) {
      var box = $('.modal-box', m) || m; box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true');
      var ttl = $('.modal-title', m); if (ttl) { if (!ttl.id) ttl.id = (m.id || 'm') + '-t'; box.setAttribute('aria-labelledby', ttl.id); }
      new MutationObserver(function () {
        if (isOpen(m) && !m.__swOpen) { m.__swOpen = true; setTimeout(function () {
          if (!isOpen(m)) return;
          var fields = modalFocusable(m), f = mobile() ? fields[0] : fields.find(function (el) { return el.matches('input,select,textarea') && !el.readOnly; }) || fields[0];
          if (f) f.focus({preventScroll:true});
        }, 90); }
        else if (!isOpen(m) && m.__swOpen) { m.__swOpen = false; var t = m.__swTrigger; if (t && t.focus) t.focus(); }
      }).observe(m, { attributes: true, attributeFilter: ['class'] });
    });
  }
  d.addEventListener('keydown', function (e) {
    if ((e.key !== 'Escape' && e.key !== 'Tab') || d.querySelector('dialog[open]')) return;
    var m = $$('.modal-overlay').filter(isOpen).pop(); if (!m) return;
    if (e.key === 'Escape') { closeModal(m); return; }
    if (e.key === 'Tab') {
      var f = modalFocusable(m); if (!f.length) return;
      var a = f[0], z = f[f.length - 1];
      if (e.shiftKey && d.activeElement === a) { e.preventDefault(); z.focus(); } else if (!e.shiftKey && d.activeElement === z) { e.preventDefault(); a.focus(); }
    }
  });

  /* ═══════════ شمارنده‌ی آماری: data-count + data-suffix (وقتی وارد دید می‌شود) ═══════════ */
  function count(el) {
    var t = parseFloat(el.getAttribute('data-count')); if (isNaN(t)) return;
    var s = el.getAttribute('data-suffix'), sfx = s === 'K' ? 'هزار' : (s || '');
    if (reduce) { el.textContent = fa(t) + sfx; return; }
    var t0 = performance.now(), dur = 420, last;
    (function tick(now) {
      var p = Math.min((now - t0) / dur, 1);
      const value = Math.round(t * (1 - (1 - p) ** 3))
      if (last !== value) el.textContent = fa(value) + sfx
      last = value
      if (p < 1) requestAnimationFrame(tick);
    })(t0);
  }
  function initCounters() {
    var els = $$('[data-count]');
    if (!('IntersectionObserver' in window)) return els.forEach(count);
    var io = new IntersectionObserver(function (es) { es.forEach(function (en) { if (en.isIntersecting) { count(en.target); io.unobserve(en.target); } }); }, { threshold: .3 });
    els.forEach(function (x) { io.observe(x); });
  }
  // ریتم ورود: --i برای لیست‌ها و ستون‌های نمودار (CSS با آن delay می‌دهد)
  function stagger() {
    if (reduce) return;
    $$('.chart-bars').forEach(function (c) { $$('.chart-col', c).forEach(function (col, i) { col.style.setProperty('--i', i); $$('.chart-bar', col).forEach(function (b) { b.style.setProperty('--i', i); }); }); });
  }

  /* ═══════════ Dynamic Island ═══════════
     SW.island(text,{type,detail,ms,icon,actions:[{label,href|fn,ghost}],loading})  → { close, update, done, el }
     سوایپ به بالا = بستن · کلیک = باز/بسته‌شدن جزئیات · با نگه‌داشتن موس/لمس تایمر مکث می‌کند */
  var IC = { info: 'info-lg', success: 'check-lg', error: 'x-lg', warning: 'exclamation-lg' };
  var host, lastKey = '', lastAt = 0;
  function island(text, o) {
    o = o || {};
    var type = o.type || 'info', detail = o.detail || '', acts = o.actions || (o.action ? [o.action] : []);
    var ms = o.loading ? 0 : (o.ms != null ? o.ms : (detail || acts.length ? 6000 : 3800));
    var key = type + '|' + text;
    if (!acts.length && !o.loading && key === lastKey && Date.now() - lastAt < 1200) return { close: function () {}, update: function () {}, done: function () {}, el: null };
    lastKey = key; lastAt = Date.now();
    if (!host || !host.isConnected) { host = el('div', 'sw-isl-host'); host.setAttribute('role', 'status'); host.setAttribute('aria-live', 'polite'); body.appendChild(host); }

    var surface = d.querySelector('dialog[open]') || body;
    if (host.parentNode !== surface) surface.appendChild(host);
    var slot = el('div', 'sw-slot'), wrap = el('div'), n = el('div', 'sw-island ' + type);
    var ic = el('span', 'ic' + (o.loading ? ' spin' : '')), ico = el('i', 'bi bi-' + (o.icon || IC[type] || IC.info)); ic.appendChild(ico);
    var bd = el('div', 'bd'), t = el('div', 't', text), dtw = el('div', 'dtw'), din = el('div', 'dt-in'), dt = el('div', 'dt', detail);
    var closed = false, timer = 0, bar = null, started = 0, remain = ms;
    function close() {
      if (closed) return; closed = true; clearTimeout(timer);
      slot.classList.remove('in'); slot.classList.add('out'); setTimeout(function () { slot.remove(); }, reduce ? 0 : 340);
    }
    din.appendChild(dt);
    if (acts.length) {
      var ab = el('div', 'acts');
      acts.forEach(function (a, i) {
        var b = el('button', 'ab' + (a.ghost || (i && !a.primary) ? ' ghost' : ''), a.label); b.type = 'button';
        b.addEventListener('click', function (ev) { ev.stopPropagation(); try { if (a.fn) a.fn(); } catch (_) {} close(); if (a.href) location.href = a.href; });
        ab.appendChild(b);
      });
      din.appendChild(ab);
    }
    dtw.appendChild(din); bd.appendChild(t); bd.appendChild(dtw); n.appendChild(ic); n.appendChild(bd);
    function mkBar() { if (bar) bar.remove(); if (!ms) return; bar = el('span', 'bar'); n.style.setProperty('--ms', ms + 'ms'); n.appendChild(bar); }
    var hovered = false, focused = false;
    function arm() { if (!ms || closed || hovered || focused || down || timer) return; started = Date.now(); clearTimeout(timer); timer = setTimeout(close, remain); n.classList.remove('paused'); }
    function pause() { if (!ms || closed) return; if (timer) remain -= Date.now() - started; clearTimeout(timer); timer = 0; n.classList.add('paused'); }
    mkBar(); wrap.appendChild(n); slot.appendChild(wrap); host.appendChild(slot);
    var live = $$('.sw-slot:not(.out)', host);
    while (live.length > 3) {
      var index = live.findIndex(function (entry) { return entry !== slot && !entry.matches(':hover,:focus-within') && !entry.querySelector('.ab'); });
      if (index < 0) break;
      var old = live.splice(index, 1)[0]; old.classList.remove('in'); old.classList.add('out'); (function (s) { setTimeout(function () { s.remove(); }, 340); })(old);
    }
    raf2(function () { slot.classList.add('in'); arm(); });
    if (acts.length) n.classList.add('ex');
    else if (detail) setTimeout(function () { if (!closed) n.classList.add('ex'); }, reduce ? 0 : 380);
    haptic(type);

    n.tabIndex = 0;
    n.addEventListener('pointerenter', function () { hovered = true; pause(); });
    n.addEventListener('pointerleave', function () { hovered = false; arm(); });
    n.addEventListener('focusin', function () { focused = true; pause(); });
    n.addEventListener('focusout', function (e) { focused = n.contains(e.relatedTarget); if (!focused) arm(); });
    var moved = false, sy = 0, sx = 0, down = false;
    n.addEventListener('pointerdown', function (e) { if (e.target.closest('button,a')) return; down = true; moved = false; sy = e.clientY; sx = e.clientX; pause(); try { n.setPointerCapture(e.pointerId); } catch (_) {} });
    n.addEventListener('pointermove', function (e) {
      if (!down) return; var dy = Math.min(0, e.clientY - sy);
      if (dy < -4) { moved = true; n.classList.add('drag'); n.style.transform = 'translateY(' + dy + 'px) scale(' + (1 + dy / 500) + ')'; n.style.opacity = String(1 + dy / 120); }
    });
    function up(e) {
      if (!down) return; down = false;
      var dy = e.clientY - sy; n.classList.remove('drag'); n.style.transform = ''; n.style.opacity = '';
      if (dy < -28) close(); else arm();
    }
    n.addEventListener('pointerup', up); n.addEventListener('pointercancel', up);
    n.addEventListener('click', function () {
      if (moved) { moved = false; return; }
      if (!detail && !acts.length) return close();
      n.classList.toggle('ex');
    });
    n.addEventListener('keydown', function (e) { if (e.target === n && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); n.click(); } if (e.key === 'Escape') close(); });

    function update(txt, p) {
      p = p || {};
      if (txt != null) t.textContent = txt;
      if (p.type) { n.classList.remove('info', 'success', 'error', 'warning'); n.classList.add(p.type); ico.className = 'bi bi-' + (p.icon || IC[p.type] || IC.info); haptic(p.type); }
      if (p.loading === false) ic.classList.remove('spin');
      if (p.detail != null) { dt.textContent = p.detail; if (p.detail) n.classList.add('ex'); }
      if (p.ms != null) { clearTimeout(timer); timer = 0; ms = p.ms; remain = ms; mkBar(); arm(); }
    }
    return { close: close, update: update, el: n, done: function (txt, ty, det) { update(txt, { type: ty || 'success', loading: false, detail: det || '', ms: 3200 }); } };
  }
  function toast(text, o) { return island(text, o); }
  function loading(text, o) { o = o || {}; o.loading = true; return island(text, o); }

  /* ═══════════ دیالوگ تایید مرکزی (موبایل و دسکتاپ) ═══════════ */
  let confirming = false
  function confirmBox(options = {}) {
    if (confirming) return Promise.resolve(false)
    confirming = true
    const dialog = el('dialog', 'panel-confirm')
    dialog.dataset.modalKind = 'confirm'
    const danger = options.danger !== false
    const heading = el('h2', '', options.title || 'تأیید عملیات')
    const message = el('p', '', options.text || '')
    heading.id = 'decision-heading'
    message.id = 'decision-message'
    dialog.setAttribute('aria-labelledby', heading.id)
    dialog.setAttribute('aria-describedby', message.id)
    const icon = el('i', danger ? 'bi bi-exclamation-triangle' : 'bi bi-check2-circle')
    icon.setAttribute('aria-hidden', 'true')
    const actions = el('div', 'decision-actions')
    const cancel = el('button', 'btn-ghost-sm', options.cancel || 'انصراف')
    const accept = el('button', danger ? 'btn-danger-sm' : 'btn-sol-sm', options.ok || 'تأیید')
    cancel.type = accept.type = 'button'
    cancel.autofocus = true
    actions.append(cancel, accept)
    dialog.append(icon, heading, message, actions)
    dialog.dataset.danger = String(danger)
    body.append(dialog)
    return new Promise(resolve => {
      dialog.onclose = () => {
        confirming = false
        dialog.remove()
        resolve(dialog.returnValue === 'accept')
      }
      dialog.onkeydown = event => event.stopPropagation()
      cancel.onclick = () => dialog.close()
      accept.onclick = () => dialog.close('accept')
      dialog.showModal()
    })
  }

  // Only the synchronous requestSubmit fired after acceptance passes this guard.
  const approved = new WeakSet()
  async function confirmSubmission(event) {
    const form = event.target
    if (event.defaultPrevented || approved.has(form) || form.method !== 'post') return
    const path = new URL(form.getAttribute('action') || location.href, location.href).pathname
    if (!path.startsWith('/sw-admin/') || ['/sw-admin/login','/sw-admin/logout'].includes(path) || form.id === 'taskForm') return
    event.preventDefault()
    event.stopImmediatePropagation()
    const trigger = event.submitter
    const danger = /\/delete\/?$/.test(path) || form.dataset.swDanger === 'true'
    const title = form.elements.namedItem('title')?.value?.trim()
    const ok = await confirmBox({
      title: danger ? 'تأیید حذف' : 'تأیید ثبت',
      text: form.dataset.swConfirm || (danger ? 'این مورد حذف شود؟' : title ? '«' + title.slice(0, 100) + '» ذخیره شود؟' : 'تغییرات را ذخیره می‌کنید؟'),
      ok: danger ? 'حذف' : 'ثبت', danger
    })
    if (!ok || !form.isConnected || trigger?.disabled) return
    approved.add(form)
    try { form.requestSubmit(trigger || undefined) } finally { approved.delete(form) }
  }
  // loading دکمه‌ی submit (فقط وقتی ارسال واقعی انجام می‌شود)
  d.addEventListener('submit', function (e) {
    if (e.defaultPrevented) return;
    var b = e.submitter && e.submitter.matches && e.submitter.matches('button,input[type=submit]') ? e.submitter : (e.target.querySelector && e.target.querySelector('button[type=submit],button:not([type]),input[type=submit]'));
    // Wait for page-specific validation/AJAX handlers before showing navigation feedback.
    if (b) setTimeout(function () { if (!e.defaultPrevented && b.isConnected) { b.classList.add('sw-loading'); b.setAttribute('aria-busy','true'); } }, 0);
  });
  addEventListener('pageshow', function (e) { if (e.persisted) $$('.sw-loading').forEach(function (b) { b.classList.remove('sw-loading'); b.removeAttribute('aria-busy'); }); });

  /* ═══════════ جستجوی سریع هدر: صفحات پنل + فیلتر زنده‌ی ردیف‌های جدول ═══════════ */
  function initDashboard() {
    const grid = $('.dashboard-grid')
    if (!grid || !$('#insights', grid)) return
    initInsightTable()
    let request
    async function refresh(form) {
      const current = $('#insights', grid)
      const url = new URL(location.href)
      const query = form ? new URLSearchParams(new FormData(form)) : url.searchParams
      if (form) url.search = query.toString()
      else if ((query.get('focus') || current.dataset.page) !== 'tasks') return
      request?.abort()
      const controller = new AbortController()
      request = controller
      current.setAttribute('aria-busy', 'true')
      const previousTab = $('[aria-pressed=true]', current)?.dataset.list
      const search = $('[data-insight-search]', current)?.value
      try {
        const response = await fetch(url, {
          headers: { 'X-Panel-View': 'insights' }, signal: controller.signal
        })
        if (response.redirected) { location.assign(response.url); return }
        if (!response.ok) throw Error()
        const html = await response.text()
        if (controller.signal.aborted) return
        const fresh = new DOMParser().parseFromString(html, 'text/html').getElementById('insights')
        if (!fresh) throw Error()
        current.replaceWith(fresh)
        initInsightTable()
        if (form) {
          history.replaceState(null, '', url.pathname + url.search + '#insights')
          $('h2', fresh).focus({ preventScroll: true })
        } else {
          const tab = $$('[data-list]', fresh).find(item => item.dataset.list === previousTab)
          tab?.click()
          const input = $('[data-insight-search]', fresh)
          if (input && search) {
            input.value = search
            input.dispatchEvent(new Event('input'))
          }
        }
      } catch (error) {
        if (!controller.signal.aborted) island('داشبورد به‌روز نشد', { type: 'error', detail: 'اتصال را بررسی کنید و دوباره «نمایش» را بزنید.' })
      } finally {
        if (!controller.signal.aborted) {
          current.removeAttribute('aria-busy')
          $('button[type=submit]', current)?.classList.remove('sw-loading')
        }
      }
    }
    grid.addEventListener('submit', event => {
      if (!event.target.matches('.insight-tools')) return
      event.preventDefault()
      refresh(event.target)
    })
    d.addEventListener('dashboard:tasks', () => refresh())
  }

  function initInsightTable() {
    const panel = $('.insight-records')
    if (!panel) return
    const input = $('[data-insight-search]', panel)
    if (!input) return
    const buttons = $$('[data-list]', panel)
    const bodies = $$('tbody', panel)
    const rows = new Map($$('tbody tr', panel).map(row => [row, norm(row.textContent)]))
    const output = $('[data-row-count]', panel)
    function filter() {
      const terms = norm(input.value).trim().split(/\s+/)
      const active = bodies.find(body => !body.hidden)
      let count = 0
      for (const row of active.rows) {
        row.hidden = !terms.every(term => rows.get(row).includes(term))
        if (!row.hidden) count++
      }
      $('tfoot', panel).hidden = count !== 0
      output.textContent = fa(count) + ' از ' + fa(active.rows.length) + ' ردیف در این جدول'
    }
    for (const button of buttons) button.addEventListener('click', () => {
      for (const tab of buttons) tab.setAttribute('aria-pressed', String(tab === button))
      for (const body of bodies) body.hidden = body.id !== button.getAttribute('aria-controls')
      filter()
    })
    input.addEventListener('input', filter)
    filter()
  }

  function initSearch() {
    const box = $('.header-search'), inp = box && $('input', box); if (!inp) return;
    const trigger = $('#openPanelSearch'), clear = el('button','sw-search-clear','×');
    clear.type='button';clear.setAttribute('aria-label','پاک کردن جستجو');clear.hidden=true;box.append(clear);
    const pop = el('div','sw-pop sw-spot');pop.id='panel-suggestions';pop.setAttribute('role','listbox');pop.setAttribute('aria-label','نتایج جستجو');box.append(pop);
    box.append(el('kbd','',isMac?'⌘K':'Ctrl K'));
    const pages = $$('.nav-item-sol').map(a=>{
      const ic=$('.nav-icon i',a), tx=$('.nav-text',a);
      return {href:a.getAttribute('href'),label:(tx||a).textContent.trim(),icon:ic?ic.className:'bi bi-arrow-left-short',group:'صفحه پنل'};
    });
    const clean = text => norm(text).replace(/[‌\s]+/g,'').trim();
    let list=[],idx=-1,timer=0,request=null,sequence=0;
    function show(open) {
      inp.setAttribute('aria-expanded',String(open));
      if(open)pop.setAttribute('data-open','');else{pop.removeAttribute('data-open');inp.removeAttribute('aria-activedescendant');}
    }
    function cancel() { clearTimeout(timer); request?.abort(); request=null; sequence++; }
    function filterRows(q) {
      const key=clean(q);
      $$('table.sol-table tbody tr').forEach(row=>{
        if(row.querySelector('.sw-empty'))return;
        row.classList.toggle('panel-search-hidden',!!key&&!clean(row.textContent).includes(key));
      });
    }
    function resetRows() { filterRows(''); }
    function close(reset=true) {
      reset=reset||box.classList.contains('is-open');
      cancel(); list=[]; idx=-1; show(false); box.classList.remove('is-open');
      trigger?.setAttribute('aria-expanded','false');
      if(reset){inp.value='';clear.hidden=true;resetRows();}
    }
    function mark() {
      $$('.sw-si',pop).forEach((a,i)=>{
        a.classList.toggle('on',i===idx);a.setAttribute('aria-selected',String(i===idx));
        if(i===idx){inp.setAttribute('aria-activedescendant',a.id);a.scrollIntoView({block:'nearest'});}
      });
      if(idx<0)inp.removeAttribute('aria-activedescendant');
    }
    function localMatches(q) {
      const key=clean(q);
      return (key?pages.filter(p=>clean(p.label).includes(key)):pages.slice(0,6)).slice(0,8);
    }
    function render(local,remote,notice) {
      list=[...local,...remote].filter(item=>typeof item.href==='string'&&/^\/sw-admin(?:\/|\?|$)/.test(item.href));
      idx=-1;pop.replaceChildren();
      let previous='';
      list.forEach((item,index)=>{
        const group=item.group||'صفحه پنل';
        if(group!==previous){const h=el('div','sw-search-group',group);h.setAttribute('role','presentation');pop.append(h);previous=group;}
        const a=el('a','sw-si');a.href=item.href;a.id='panel-option-'+index;a.setAttribute('role','option');a.setAttribute('aria-selected','false');a.tabIndex=-1;
        const ic=el('span','ico');const iconName=String(item.icon||'bi bi-search').replace(/[^a-z0-9 -]/gi,'');
        ic.append(el('i',iconName.startsWith('bi ')?iconName:'bi '+iconName));
        const tx=el('span','sw-search-result-text');tx.append(el('b','',item.label));a.append(ic,tx);pop.append(a);
      });
      if(notice){const n=el('div','sw-search-notice',notice);n.setAttribute('role','status');pop.append(n);}
      show(true);
    }
    function search() {
      cancel();const token=sequence,q=inp.value.trim(),local=localMatches(q);
      clear.hidden=!q;filterRows(q);
      if(q.length<2){render(local,[],q?'برای جستجوی اطلاعات حداقل دو حرف وارد کنید.':'صفحه یا عنوان مورد نظر را بنویسید.');return;}
      render(local,[],'در حال جستجوی اطلاعات…');
      timer=setTimeout(async()=>{
        request=new AbortController();
        try {
          const response=await fetch('/sw-admin/api/search?q='+encodeURIComponent(q),{headers:{Accept:'application/json'},signal:request.signal,credentials:'same-origin'});
          if(!response.ok)throw Error('search');
          const json=await response.json();if(sequence!==token)return;
          const hits=Array.isArray(json.items)?json.items:[];
          render(local,hits,json.partial?'بعضی نتایج موقتا در دسترس نیستند.':(!local.length&&!hits.length?'نتیجه ای پیدا نشد.':null));
        }catch(error){if(sequence===token&&error.name!=='AbortError')render(local,[],'جستجوی اطلاعات موقتا در دسترس نیست.');}
      },260);
    }
    function open(){if(!inp.getClientRects().length){box.classList.add('is-open');trigger?.setAttribute('aria-expanded','true');}inp.focus();search();}
    trigger?.addEventListener('click',()=>{if(box.classList.contains('is-open'))close();else{box.classList.add('is-open');trigger.setAttribute('aria-expanded','true');open();}});
    clear.addEventListener('click',()=>{inp.value='';inp.focus();search();});
    inp.addEventListener('input',search);inp.addEventListener('focus',()=>{if(!pop.hasAttribute('data-open'))search();});
    inp.addEventListener('keydown',e=>{
      if(e.isComposing)return;
      if(e.key==='ArrowDown'&&list.length){e.preventDefault();idx=(idx+1)%list.length;mark();}
      else if(e.key==='ArrowUp'&&list.length){e.preventDefault();idx=idx<=0?list.length-1:idx-1;mark();}
      else if(e.key==='Enter'&&list.length){e.preventDefault();location.assign(list[Math.max(0,idx)].href);}
      else if(e.key==='Escape'){e.preventDefault();close();trigger?.getClientRects().length?trigger.focus():inp.blur();}
      else if(e.key==='Tab'){close(false);}
    });
    d.addEventListener('click',e=>{if(!box.contains(e.target)&&!trigger?.contains(e.target))close(false);});
    d.addEventListener('keydown',e=>{
      const typing=/^(INPUT|TEXTAREA|SELECT)$/.test(d.activeElement?.tagName)||d.activeElement?.isContentEditable;
      if(((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k')||(e.key==='/'&&!typing)){e.preventDefault();open();inp.select();}
    });
    // Deep links use existing list filters; no edit or data mutation.
    const find=new URLSearchParams(location.search).get('find');
    if(find) {
      const field=$('#blogSearch,#portSearch,#projectSearch,#invSearch,#taskSearch,#clientSearch');
      if(field){field.value=find;field.dispatchEvent(new Event('input',{bubbles:true}));}
    }
  }

  /* ═══════════ اعلان های زنده و تنظیمات حساب ═══════════ */
  var NF = { url: '/sw-admin/api/notifications', items: [], seen: null, off: false, timer: 0, last: 0, every: 30000 };
  var noticePages = {
    projects: ['پروژه ها','bi-kanban'], blog: ['مقالات','bi-journal-text'],
    portfolio: ['نمونه کارها','bi-collection'], invoices: ['فاکتورها','bi-receipt'],
    tasks: ['وظایف','bi-list-check'], tickets: ['تیکت ها','bi-ticket-detailed-fill'],
    clients: ['مشتریان','bi-people'], prospects: ['مشتریان بالقوه','bi-funnel'],
    reviews: ['نظرات','bi-chat-dots'], dailyreports: ['گزارش روزانه','bi-clipboard-data']
  };
  function noticeIcon(item) { return /^[a-z0-9-]+$/.test(item.icon || '') ? 'bi-' + item.icon : (noticePages[item.page] || ['', 'bi-bell'])[1]; }
  function noticeTone(item) {return ['info','success','error','warning'].includes(item.tone) ? item.tone : 'info';}
  function noticeImage(value) { return typeof value === 'string' && /^\/(?:uploads|assets)\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_.-]+\.(?:png|jpe?g|webp|gif|avif)$/i.test(value) && !value.includes('..'); }
  function relTime(v) {
    var s = Math.max(0, Math.round((Date.now() - new Date(v).getTime()) / 1000)); if (!isFinite(s)) return '';
    if (s < 45) return 'همین حالا'; var m = Math.round(s / 60); if (m < 60) return fa(m) + ' دقیقه پیش';
    var h = Math.round(m / 60); if (h < 24) return fa(h) + ' ساعت پیش'; return fa(Math.round(h / 24)) + ' روز پیش';
  }
  function noticeButton(label, classes, icon) {
    var button = el('button', classes); button.type = 'button';
    if (icon) { var i = el('i', 'bi ' + icon); i.setAttribute('aria-hidden','true'); button.appendChild(i); }
    button.appendChild(d.createTextNode(label)); return button;
  }
  function notificationPreferences(box, onSaved) {
    var endpoint = '/sw-admin/api/notifications/preferences';
    var pending = false, status = el('p', 'set-desc', 'در حال دریافت تنظیمات اعلان...');
    status.setAttribute('role','status'); status.setAttribute('aria-live','polite');
    box.replaceChildren(status);
    function request(options) {
      return fetch(endpoint, { credentials:'same-origin', headers:{ Accept:'application/json' }, ...options })
        .then(async function(r) { var data = await r.json().catch(function(){return {};}); if (!r.ok) throw Error(data.message || 'تنظیمات اعلان در دسترس نیست.'); return data; });
    }
    function render(items) {
      var rows = [], controls = [], changes = {};
      var actions = el('div','sw-notif-pref-actions'), save = noticeButton('ذخیره تنظیمات','btn-sol-sm','bi-check-lg');
      save.disabled = true;
      var grouped = new Map();
      items.forEach(function(item) {
        if (!noticePages[item.page]) return;
        if (!grouped.has(item.page)) grouped.set(item.page, []);
        grouped.get(item.page).push(item);
      });
      grouped.forEach(function(group, page) {
        var section = el('section','sw-notif-pref-group'), heading = el('h3','set-title');
        var icon = el('i','bi ' + noticePages[page][1]); icon.setAttribute('aria-hidden','true');
        heading.append(icon, d.createTextNode(' ' + noticePages[page][0])); section.appendChild(heading);
        group.forEach(function(item) {
          var row = el('label','sw-notif-pref-row'), text = el('span','sw-notif-pref-label'), sw = el('span','sw-toggle');
          var itemIcon = el('i','bi '+noticeIcon(item)); itemIcon.setAttribute('aria-hidden','true'); text.append(itemIcon,d.createTextNode(item.title));
          var input = el('input'); input.type='checkbox'; input.checked = item.enabled !== false;
          sw.append(input, el('span','sw-slider')); row.append(text, sw); section.appendChild(row);
          controls.push(input);
          input.addEventListener('change', function() {
            if(input.checked === item.enabled) delete changes[item.key]; else changes[item.key] = input.checked;
            save.disabled = !Object.keys(changes).length || pending;
            status.textContent = save.disabled ? 'تغییرات با ذخیره اعمال می شوند.' : 'تغییرات ذخیره نشده اند.';
          });
        });
        rows.push(section);
      });
      if (!rows.length) { status.textContent = 'اعلانی متناسب با سطح دسترسی شما وجود ندارد.'; box.replaceChildren(status); return; }
      actions.append(status,save); status.textContent = 'تغییرات با ذخیره اعمال می شوند.';
      if(box.closest('.sw-notification-settings')) box.replaceChildren(actions,...rows);
      else box.replaceChildren(...rows,actions);
      save.addEventListener('click',async function() {
        if (pending || !Object.keys(changes).length) return;
        pending=true; save.disabled=true; controls.forEach(function(input){input.disabled=true;});
        box.setAttribute('aria-busy','true'); status.textContent='در حال ذخیره...';
        try {
          var data = await request({method:'POST',headers:{'Accept':'application/json','Content-Type':'application/json','X-SW-Notifications':'1'},body:JSON.stringify({preferences:changes})});
          pending=false; box.removeAttribute('aria-busy'); render(data.preferences || []); status.textContent='تنظیمات اعلان ذخیره شد.';
          if(onSaved)onSaved();
        } catch(error) {
          status.textContent=error.message; pending=false; box.removeAttribute('aria-busy'); controls.forEach(function(input){input.disabled=false;}); save.disabled=false;
        }
      });
    }
    request().then(function(data){render(data.preferences || []);}).catch(function(error) {
      status.textContent=error.message;
      var retry=noticeButton('تلاش دوباره','btn-ghost-sm','bi-arrow-clockwise'); retry.addEventListener('click',function(){notificationPreferences(box,onSaved);}); box.appendChild(retry);
    });
  }

  function initNotif() {
    var ico = $('.hdr-btn .bi-bell-fill'), bell = ico && ico.closest('.hdr-btn');
    var settingsBoxes = $$('[data-notification-preferences]');
    if (!bell || !$('.sidebar')) { settingsBoxes.forEach(function(box){notificationPreferences(box);}); return; }
    var panel = el('div','sw-pop sw-notif'); panel.id='swNotif'; bell.parentNode.appendChild(panel);
    bell.setAttribute('aria-haspopup','true'); bell.setAttribute('aria-expanded','false'); bell.setAttribute('aria-controls',panel.id);
    panel.setAttribute('role','region'); panel.setAttribute('aria-label','مرکز اعلان ها');
    var account=bell.dataset.account || 'local';
    var readKey='sw-notif-read:' + account, openKey='sw-notif-open:' + account;
    var readIds=new Set();
    try { var stored=JSON.parse(store(readKey) || '[]'); if(Array.isArray(stored))readIds=new Set(stored.map(String)); } catch(_){}
    var cutoff=Number(store(openKey)) || 0;
    function unread(item) { return new Date(item.at).getTime() > cutoff && !readIds.has(String(item.id)); }
    function persistRead() { store(readKey,JSON.stringify(Array.from(readIds).slice(-180))); }
    function markRead(item) { readIds.add(String(item.id)); persistRead(); dot(); }
    function unseen() { return NF.items.filter(unread).length; }
    function dot() {
      var badgeEl=$('.hdr-notif-dot',bell), u=NF.seen ? unseen() : 0;
      if (!NF.seen) return;
      if(u && !badgeEl){badgeEl=el('span','hdr-notif-dot');bell.appendChild(badgeEl);}
      if(badgeEl){badgeEl.hidden=!u;if(u)badgeEl.textContent=fa(u>99?99:u);}
      bell.setAttribute('aria-label',u ? 'اعلان ها، ' + fa(u) + ' خوانده نشده' : 'اعلان ها');
    }
    function badge(n) {
      var a = $('.nav-item-sol[href$="/tickets"]'); if (!a) return;
      var b = $('.nav-badge', a);
      if (n > 0) { if (!b) { b = el('span', 'nav-badge'); a.appendChild(b); } if (b.textContent !== fa(n)) { b.textContent = fa(n); b.style.animation = 'none'; void b.offsetWidth; b.style.animation = ''; } }
      else if (b) b.remove();
    }
    var head=el('div','hd'), heading=el('span','','اعلان های من'), headActions=el('div','sw-notif-head-actions');
    var readAll=noticeButton('','btn-icon','bi-check2-all'); readAll.title='علامت گذاری همه به عنوان خوانده شده'; readAll.setAttribute('aria-label',readAll.title);
    var prefs=noticeButton('','btn-icon','bi-gear'); prefs.title='تنظیم اعلان ها'; prefs.setAttribute('aria-label',prefs.title); prefs.setAttribute('aria-expanded','false');
    headActions.append(readAll,prefs); head.append(heading,headActions);
    var controls=el('div','sw-notif-controls'), tabs=el('div','sw-notif-filter'), all=noticeButton('همه','btn-ghost-sm'), unreadBtn=noticeButton('خوانده نشده','btn-ghost-sm');
    var category=el('select','sol-select'); category.setAttribute('aria-label','فیلتر نوع اعلان');
    tabs.append(all,unreadBtn); controls.append(tabs,category);
    var list=el('div','sw-notif-list'); list.setAttribute('aria-live','polite');
    var connection=el('div','sw-notif-connection'); connection.hidden=true; connection.setAttribute('role','status');
    var retry=noticeButton('تلاش دوباره','btn-ghost-sm','bi-arrow-clockwise'); retry.addEventListener('click',poll);
    connection.append(el('span','','اتصال به مرکز اعلان ها برقرار نشد.'),retry);
    var boxes=el('div','sw-notif-pop-prefs'); boxes.hidden=true;
    panel.append(head,connection,controls,list,boxes);
    var onlyUnread=false, categoryPage='', showPrefs=false, prefsLoaded=false, polling=false;
    function render() {
      var total=unseen(); heading.textContent='اعلان های من' + (total ? ' · ' + fa(total) : '');
      readAll.disabled=!total;
      all.setAttribute('aria-pressed',String(!onlyUnread)); unreadBtn.setAttribute('aria-pressed',String(onlyUnread));
      unreadBtn.textContent='خوانده نشده' + (total ? ' (' + fa(total) + ')' : '');
      var pages=Array.from(new Set(NF.items.map(function(item){return item.page;})));
      var selected=categoryPage, options=[new Option('همه بخش ها','')];
      pages.forEach(function(page){if(noticePages[page])options.push(new Option(noticePages[page][0],page));});
      category.replaceChildren(...options); category.value=pages.includes(selected)?selected:''; categoryPage=category.value;
      var items=NF.items.filter(function(i){return (!onlyUnread || unread(i)) && (!categoryPage || categoryPage===i.page);});
      var kids=[];
      if(!items.length) {var em=el('div','sw-empty');em.append(el('i','bi bi-bell-slash'),el('div','',NF.seen ? 'اعلانی در این بخش ندارید' : 'در حال دریافت اعلان ها...'));kids.push(em);}
      items.forEach(function(i){
        var a=el('a','sw-ni'+(unread(i)?' new':'')), ic=el('span','ico'), tx=el('span','tx'), itemPage=noticePages[i.page]||['اعلان','bi-bell'];
        var symbol=el('i','bi '+noticeIcon(i)); symbol.setAttribute('aria-hidden','true'); ic.dataset.tone=noticeTone(i); ic.appendChild(symbol);
        if(noticeImage(i.image)){
          var image=el('img');image.alt='';image.loading='lazy';image.width=56;image.height=56;image.src=i.image;
          image.addEventListener('load',function(){ic.classList.add('has-image');symbol.classList.add('sw-notif-mini-icon');});
          image.addEventListener('error',function(){image.remove();});
          ic.appendChild(image);
        }
        tx.append(el('b','',i.title||'اعلان'),el('small','sw-notif-desc',i.body),el('small','sw-notif-meta',itemPage[0]+' · '+relTime(i.at)));
        a.href=typeof i.href==='string' && i.href.startsWith('/sw-admin/') && !i.href.startsWith('//') ? i.href : '/sw-admin/';
        a.dataset.noticeId=String(i.id);a.append(ic,tx);a.addEventListener('click',function(){markRead(i);});kids.push(a);
      });
      var scrollTop=list.scrollTop, focusId=d.activeElement?.dataset.noticeId;
      list.replaceChildren(...kids);list.scrollTop=scrollTop;
      if(focusId){var matching=Array.from(list.querySelectorAll('[data-notice-id]')).find(function(a){return a.dataset.noticeId===focusId;});matching?.focus({preventScroll:true});}
    }
    all.addEventListener('click',function(){onlyUnread=false;render();});
    unreadBtn.addEventListener('click',function(){onlyUnread=true;render();});
    category.addEventListener('change',function(){categoryPage=category.value;render();});
    readAll.addEventListener('click',function(){
      NF.items.forEach(function(item){readIds.add(String(item.id));});persistRead();
      cutoff=Date.now();store(openKey,String(cutoff));dot();render();
    });
    prefs.addEventListener('click',function(){
      showPrefs=!showPrefs; prefs.setAttribute('aria-expanded',String(showPrefs)); boxes.hidden=!showPrefs;controls.hidden=showPrefs;list.hidden=showPrefs;
      if(showPrefs && !prefsLoaded){prefsLoaded=true;notificationPreferences(boxes,poll);}
    });
    function setOpen(o) {
      if(o){render();panel.setAttribute('data-open','');if(!NF.seen || Date.now()-NF.last>15000)poll();}
      else panel.removeAttribute('data-open');
      bell.setAttribute('aria-expanded',String(o));
    }
    bell.addEventListener('click',function(e){ e.stopPropagation(); setOpen(!panel.hasAttribute('data-open'));});
    d.addEventListener('click',function(e){ if(!panel.contains(e.target) && !bell.contains(e.target))setOpen(false); });
    d.addEventListener('keydown',function(e){if(e.key==='Escape' && panel.hasAttribute('data-open')){setOpen(false);bell.focus();}});
    settingsBoxes.forEach(function(box){notificationPreferences(box,poll);});
    function apply(j) {
      if(!j)return;
      var items=(j.items||[]).slice(), ids=items.map(function(i){return String(i.id);});
      if(NF.seen) {
        var fresh=items.filter(function(i){return NF.seen.indexOf(String(i.id))<0 && unread(i);});
        if(fresh.length && store('sw-notify')!=='off') {
          var f=fresh[0];
          island(fresh.length===1 ? (f.title||'اعلان جدید') : fa(fresh.length)+' اعلان جدید',{
            type:fresh.length===1 ? noticeTone(f) : 'info',icon:fresh.length===1 ? noticeIcon(f).replace(/^bi-/,'') : 'bell-fill',detail:fresh.length===1 ? (f.body||'') : (f.title||''),ms:7000,
            actions:[{label:'مشاهده',href:f.href||'/sw-admin/',primary:true},{label:'بعدا',ghost:true}]
          });
          if(!reduce){bell.classList.remove('ring');void bell.offsetWidth;bell.classList.add('ring');}
        }
      }
      var changed=JSON.stringify(items)!==JSON.stringify(NF.items);
      var first=!NF.seen;NF.seen=ids;NF.items=items;badge(Number(j.tickets)||0);dot();connection.hidden=true;
      if(panel.hasAttribute('data-open') && (changed || first))render();
    }
    function schedule(){clearTimeout(NF.timer);if(!NF.off)NF.timer=setTimeout(poll,NF.every);}
    function poll(){
      if(NF.off || polling)return;
      if(d.hidden)return schedule();
      polling=true;NF.last=Date.now();
      fetch(NF.url,{credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json'}}).then(function(r){
        if([401,403,404].includes(r.status) || r.redirected){NF.off=true;return null;}
        if(!r.ok)throw Error('اعلان ها دریافت نشد.');
        return r.json();
      }).then(apply).catch(function(){
        connection.hidden=false;
        if(!NF.seen && panel.hasAttribute('data-open'))list.replaceChildren(el('div','sw-empty','اعلان ها در دسترس نیستند. دوباره تلاش کنید.'));
      }).finally(function(){polling=false;schedule();});
    }
    d.addEventListener('visibilitychange',function(){if(!d.hidden && !NF.off && Date.now()-NF.last>15000)poll();});
    addEventListener('online',poll);
    // Do not overwrite an open preference form while notifications are refreshed.
    setTimeout(poll,1500);
  }

  /* ═══════════ اتصال اینترنت ═══════════ */
  var offIsl;
  addEventListener('offline', function () { offIsl = island('اتصال اینترنت قطع است', { type: 'warning', icon: 'wifi-off', ms: 0, detail: 'تا برقراری اتصال نمی‌توانید اطلاعات را دریافت یا ذخیره کنید.' }); });
  addEventListener('online', function () { if (offIsl) offIsl.close(); offIsl = null; island('اتصال برقرار شد', { type: 'success', icon: 'wifi' }); });

  d.addEventListener('close', function (e) { if (host && e.target.contains(host)) body.appendChild(host); }, true);
  function showResult(notice) {
    if (!notice) return;
    var opts = { type: notice.type || 'success' };
    if (notice.undo) {
      opts.ms = 8500;
      opts.actions = [{ label: 'بازگردانی', fn: async function () {
        try {
          var response = await fetch('/sw-admin/actions/' + encodeURIComponent(notice.undo) + '/undo', {
            method: 'POST', headers: { Accept: 'application/json', 'X-SW-Undo': '1' }
          });
          var result = await response.json();
          if (!response.ok) throw Error(result.message || 'تغییر برگردانده نشد.');
          var handled = !d.dispatchEvent(new CustomEvent('sw:undo', { detail: result, cancelable: true }));
          if (handled) island(result.message, { type: 'success' });
          else { sessionStorage.setItem('sw-undo-result', result.message); location.reload(); }
        } catch (err) { island(err.message || 'تغییر برگردانده نشد.', { type: 'error' }); }
      }}];
    }
    island(notice.message, opts);
  }
  function responseNotice(header) { if (header) showResult(JSON.parse(decodeURIComponent(header))); }
  async function mutation(url, options) {
    var response = await fetch(url, options);
    if (response.redirected || response.status === 401) throw Error('نشست شما پایان یافته است. دوباره وارد شوید.');
    if (response.ok) responseNotice(response.headers.get('X-SW-Notice'));
    return response;
  }
  function flashFromQuery() {
    var data = d.querySelector('[data-action-notice]'), url = new URL(location.href);
    if (data) showResult(JSON.parse(data.dataset.actionNotice));
    else if (url.searchParams.has('error')) island(url.searchParams.get('error'), { type: 'error' });
    var undone = sessionStorage.getItem('sw-undo-result');
    if (undone) { sessionStorage.removeItem('sw-undo-result'); island(undone, { type: 'success' }); }
    if (url.searchParams.has('success') || url.searchParams.has('error')) {
      url.searchParams.delete('success'); url.searchParams.delete('error'); history.replaceState(null, '', url.pathname + url.search + url.hash);
    }
  }

  /* ═══════════ ارتقای صفحات موجود ═══════════ */
  var ICON_LABELS = { 'bi-pencil': 'ویرایش', 'bi-trash': 'حذف', 'bi-eye': 'مشاهده', 'bi-x-lg': 'بستن', 'bi-plus-lg': 'افزودن', 'bi-download': 'دریافت فایل', 'bi-three-dots': 'گزینه‌ها', 'bi-three-dots-vertical': 'گزینه‌ها', 'bi-check-lg': 'تأیید', 'bi-search': 'جست‌وجو', 'bi-bell-fill': 'اعلان‌ها', 'bi-moon-stars-fill': 'تغییر تم', 'bi-sun-fill': 'تغییر تم', 'bi-chevron-right': 'قبلی', 'bi-chevron-left': 'بعدی', 'bi-fullscreen': 'تمام‌صفحه', 'bi-layout-sidebar-reverse': 'منو' };
  function labelIcons(r) {
    $$('button,a', r).forEach(function (b) {
      if (b.hasAttribute('aria-label') || (b.textContent || '').trim()) return;
      var i = $('i.bi', b); if (!i) return;
      var t = b.getAttribute('title'), k = Object.keys(ICON_LABELS).filter(function (c) { return i.classList.contains(c); })[0];
      if (t || k) b.setAttribute('aria-label', t || ICON_LABELS[k]);
    });
  }
  function initTableCards() {
    const media = matchMedia('(max-width: 767.98px)')
    const pending = new Set()
    let frame = 0
    function flush() {
      frame = 0
      for (const table of pending) {
        if (!table.isConnected || !table.tHead?.rows.length) continue
        const headers = Array.from(table.tHead.rows[0].cells, th => th.textContent.trim())
        table.classList.add('panel-table')
        for (const group of table.tBodies) {
          for (const row of group.rows) {
            for (const cell of row.cells) {
              const label = cell.colSpan > 1 ? '' : headers[cell.cellIndex] || ''
              if (cell.dataset.column !== label) cell.dataset.column = label
            }
          }
        }
      }
      pending.clear()
    }
    function schedule(table) {
      if (!table) return
      pending.add(table)
      if (!frame) frame = requestAnimationFrame(flush)
    }
    const observer = new MutationObserver(changes => {
      for (const change of changes) {
        for (const node of change.addedNodes) {
          if (node.nodeType !== 1) continue
          if (node.matches('tr,tbody,thead,td,th')) schedule(node.closest('table'))
          else if (node.matches('table')) schedule(node)
          else if (node.childElementCount) node.querySelectorAll('table').forEach(schedule)
        }
      }
    })
    function update() {
      observer.disconnect()
      if (!media.matches) return
      d.querySelectorAll('table').forEach(schedule)
      observer.observe(body, { childList: true, subtree: true })
    }
    media.addEventListener('change', update)
    update()
  }

  function wrapTables() {
    $$('table.sol-table').forEach(function (t) {
      var p = t.parentElement; if (!p || p.classList.contains('sw-tw') || /(auto|scroll)/.test(getComputedStyle(p).overflowX)) return;
      var w = el('div', 'sw-tw'); p.insertBefore(w, t); w.appendChild(t);
    });
  }
  d.addEventListener('DOMContentLoaded', function () {
    syncNav(); initCounters(); stagger(); labelIcons(); wrapTables(); initTableCards(); watchModals(); initSearch(); initDashboard(); initNotif(); flashFromQuery();
  });

  /* ═══════════ ابزارهای مشترک صفحات: SW.table · SW.validate · SW.csv · SW.fmt (DOM امن؛ بدون innerHTML) ═══════════ */
  function h(tag, attrs) {
    var e = d.createElement(tag), k, a = attrs || {};
    for (k in a) { if (a[k] == null || a[k] === false) continue; if (k === 'class') e.className = a[k]; else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), a[k]); else e.setAttribute(k, a[k] === true ? '' : a[k]); }
    for (var i = 2; i < arguments.length; i++) [].concat(arguments[i]).forEach(function (c) { if (c != null && c !== false) e.appendChild(c.nodeType ? c : d.createTextNode(String(c))); });
    return e;
  }
  var fmt = {
    fa: fa,
    money: function (n) { return Number(Math.round(n)).toLocaleString('fa-IR') + ' تومان'; },
    date: function (v) { return v ? new Intl.DateTimeFormat('fa-IR-u-ca-persian', { dateStyle: 'medium' }).format(new Date(v)) : '—'; }
  };
  function chip(text, kind) { return h('span', { class: 'badge-status ' + (kind || '') }, text); }
  function csv(name, cols, rows) {
    var q = function (v) { v = String(v == null ? '' : v); if (/^[=+\-@]/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; };
    var txt = [cols.map(function (c) { return q(c.label); }).join(',')].concat(rows.map(function (r) { return cols.map(function (c) { return q(c.text ? c.text(r) : r[c.k]); }).join(','); })).join('\r\n');
    var a = h('a', { href: URL.createObjectURL(new Blob(['\ufeff' + txt], { type: 'text/csv;charset=utf-8' })), download: name + '.csv' });
    body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  }
  // جدول: جستجو، فیلتر، مرتب‌سازی، Pagination، CSV
  function table(o) {
    var S = { q: '', f: {}, sort: null, dir: 1, page: 1 }, ps = o.pageSize || 8, rows = o.rows;
    var tb = h('tbody'), pg = h('div', { class: 'sw-pager' }), cnt = h('span', { class: 'badge-status' });
    var q = h('input', { type: 'search', placeholder: 'جست‌وجو…', 'aria-label': 'جست‌وجو', oninput: function (e) { S.q = e.target.value.trim(); S.page = 1; draw(); } });
    var fs = (o.filters || []).map(function (f) {
      return h('select', { class: 'sol-select', 'aria-label': f.label, onchange: function (e) { S.f[f.k] = e.target.value; S.page = 1; draw(); } }, h('option', { value: '' }, f.label + ': همه'), f.options.map(function (op) { return h('option', { value: op[0] }, op[1]); }));
    });
    var th = h('tr', {}, o.columns.map(function (c) {
      return h('th', { scope: 'col', tabindex: c.sort === false ? null : 0, 'aria-sort': 'none', onclick: function () { if (c.sort !== false) sortBy(c.k); }, onkeydown: function (e) { if (e.key === 'Enter' && c.sort !== false) sortBy(c.k); } }, c.label);
    }).concat(o.actions ? [h('th', {}, '')] : []));
    function sortBy(k) { S.dir = S.sort === k ? -S.dir : 1; S.sort = k; draw(); }
    function view() {
      var qn = norm(S.q);
      var r = rows.filter(function (x) { return (!qn || (o.search || []).some(function (k) { return norm(x[k]).indexOf(qn) > -1; })) && (o.filters || []).every(function (f) { return !S.f[f.k] || x[f.k] === S.f[f.k]; }); });
      if (S.sort) r = r.slice().sort(function (a, b) { return (a[S.sort] > b[S.sort] ? 1 : -1) * S.dir; });
      return r;
    }
    function draw() {
      var r = view(), pages = Math.max(1, Math.ceil(r.length / ps)); S.page = Math.min(S.page, pages);
      var cur = r.slice((S.page - 1) * ps, S.page * ps);
      tb.replaceChildren.apply(tb, cur.length ? cur.map(function (x) { return h('tr', {}, o.columns.map(function (c) { return h('td', {}, c.render ? c.render(x) : x[c.k]); }).concat(o.actions ? [h('td', { style: 'white-space:nowrap' }, o.actions(x))] : [])); })
        : [h('tr', {}, h('td', { colspan: o.columns.length + (o.actions ? 1 : 0) }, h('div', { class: 'sw-empty' }, h('i', { class: 'bi bi-inbox' }), h('strong', {}, o.empty || 'موردی پیدا نشد'), h('div', {}, o.emptyHint || 'فیلترها یا عبارت جست‌وجو را تغییر دهید.'))))]);
      cnt.textContent = fa(r.length) + ' مورد';
      var btn = function (t, dis, fn, on, label) { return h('button', { type: 'button', class: on ? 'pg-btn active' : 'pg-btn', disabled: dis, 'aria-label': label, 'aria-current': on ? 'page' : null, onclick: fn }, t); };
      var nums = []; for (var i = 1; i <= pages; i++) (function (i) { nums.push(btn(fa(i), false, function () { S.page = i; draw(); }, i === S.page)); })(i);
      pg.replaceChildren.apply(pg, [btn(h('i', { class: 'bi bi-chevron-right' }), S.page === 1, function () { S.page--; draw(); }, false, 'قبلی')].concat(nums, [btn(h('i', { class: 'bi bi-chevron-left' }), S.page === pages, function () { S.page++; draw(); }, false, 'بعدی')]));
      var hs = th.children; for (var j = 0; j < o.columns.length; j++) hs[j].setAttribute('aria-sort', S.sort === o.columns[j].k ? (S.dir > 0 ? 'ascending' : 'descending') : 'none');
    }
    var exp = o.csvName ? h('button', { type: 'button', class: 'btn-ghost-sm', onclick: function () { csv(o.csvName, o.columns.filter(function (c) { return c.csv !== false; }), view()); toast('فایل CSV ساخته شد', { type: 'success' }); } }, h('i', { class: 'bi bi-download' }), 'CSV') : null;
    var rootEl = h('div', {}, h('div', { class: 'sw-bar' }, h('label', { class: 'sw-search' }, h('i', { class: 'bi bi-search', 'aria-hidden': 'true' }), q), fs, cnt, exp), h('div', { class: 'sw-tw' }, h('table', { class: 'sol-table' }, h('thead', {}, th), tb)), pg);
    o.mount.replaceChildren(rootEl); draw();
    return { refresh: function (nr) { if (nr) rows = nr; draw(); } };
  }
  // اعتبارسنجی فرم کلاینتی: data-rule="required|email|phone|min:0|max:100|url|num" (جایگزین اعتبارسنجی سرور نیست)
  var RULES = { email: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'نشانی ایمیل را بررسی کنید.'], phone: [/^0?9\d{9}$|^0\d{10}$/, 'شماره تماس را بررسی کنید.'], url: [/^https?:\/\/[^\s]+$/i, 'نشانی باید با http:// یا https:// شروع شود.'] };
  function validate(form) {
    var first = null;
    $$('[data-rule]', form).forEach(function (x) {
      var v = (x.value || '').trim(), msg = '';
      x.getAttribute('data-rule').split('|').forEach(function (r) {
        if (msg) return; var p = r.split(':'), n = p[0];
        if (n === 'required' && !v) msg = 'این بخش را تکمیل کنید.';
        else if (v && RULES[n] && !RULES[n][0].test(v)) msg = RULES[n][1];
        else if (v && n === 'min' && Number(v) < Number(p[1])) msg = 'مقدار نمی‌تواند کمتر از ' + fa(p[1]) + ' باشد.';
        else if (v && n === 'max' && Number(v) > Number(p[1])) msg = 'مقدار نمی‌تواند بیشتر از ' + fa(p[1]) + ' باشد.';
        else if (v && n === 'num' && isNaN(Number(v))) msg = 'فقط عدد وارد کنید.';
      });
      var err = x.parentNode.querySelector('.sw-err') || x.parentNode.appendChild(h('div', { class: 'sw-err', role: 'alert' }));
      err.textContent = msg; x.classList.toggle('is-invalid', !!msg); x.setAttribute('aria-invalid', msg ? 'true' : 'false');
      if (msg && !first) first = x;
    });
    if (first) { first.focus(); island('فرم را بررسی کنید', { type: 'error', detail: 'بخش‌های مشخص‌شده را بررسی کنید.' }); }
    return !first;
  }
  // فرم‌های data-mock: تا وصل‌شدن Backend، ذخیره‌ی واقعی انجام نمی‌شود و فقط بازخورد نمایشی می‌دهند
  d.addEventListener('submit', function (e) {
    var f = e.target; if (!f.matches || !f.matches('form[data-validate]')) return;
    if (!validate(f)) { e.preventDefault(); e.stopImmediatePropagation(); $$('.sw-loading', f).forEach(function (b) { b.classList.remove('sw-loading'); }); return; }
    if (f.hasAttribute('data-mock')) { e.preventDefault(); e.stopImmediatePropagation(); island(f.getAttribute('data-mock-msg') || 'تغییرات ذخیره نشد', { type: 'info', detail: 'این فرم نمایشی است و اطلاعاتی ارسال نمی‌کند.' }); }
  }, true);

  d.addEventListener('submit', confirmSubmission, true)

  function setTheme(mode) { window.SoulTheme.set(mode); }

  window.SW = { mutation: mutation, responseNotice: responseNotice, setTheme: setTheme, toast: toast, island: island, loading: loading, confirm: confirmBox, h: h, fmt: fmt, chip: chip, csv: csv, table: table, validate: validate };
  window.swNotify = function (m, type) { try { island(m, { type: type || 'error' }); } catch (_) { alert(m); } };
})();
