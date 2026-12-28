/* Shared Jalali date UI. Date-only Gregorian values continue to reach existing routes. */
(function () {
  'use strict';
  if (!window.jalaliDatepicker) return;
  const day = 86400000;
  const digits = s => String(s || '').replace(/[۰-۹]/g, c => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c))).replace(/[٠-٩]/g, c => String('٠١٢٣٤٥٦٧٨٩'.indexOf(c)));
  const pad = v => String(v).padStart(2, '0');
  const fmt = new Intl.DateTimeFormat('en-US-u-ca-persian-nu-latn', { timeZone: 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' });
  function jalali(ms) {
    const p = Object.fromEntries(fmt.formatToParts(new Date(ms)).map(x => [x.type, x.value]));
    return p.year + '/' + pad(p.month) + '/' + pad(p.day);
  }
  function display(iso) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '';
    const ms = Date.parse(iso + 'T12:00:00Z');
    return Number.isFinite(ms) ? jalali(ms) : '';
  }
  function isoDate(value) {
    const m = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(digits(value).trim());
    if (!m) return '';
    const y = +m[1], mon = +m[2], d = +m[3];
    if (y < 1000 || y > 1999 || mon < 1 || mon > 12 || d < 1 || d > 31) return '';
    const target = y + '/' + pad(mon) + '/' + pad(d);
    // Binary search one Persian year with the browser's calendar, avoiding timezone and leap-day drift.
    let lo = Math.floor(Date.UTC(y + 621, 2, 18, 12) / day);
    let hi = lo + 370;
    while (lo <= hi) {
      const mid = Math.floor((lo + hi) / 2);
      const ms = mid * day + day / 2;
      const actual = jalali(ms);
      if (actual === target) return new Date(ms).toISOString().slice(0, 10);
      if (actual < target) lo = mid + 1; else hi = mid - 1;
    }
    return '';
  }
  function decorate(original) {
    if (original.dataset.jalaliReady || original.type !== 'date') return;
    const visible = document.createElement('input');
    visible.className = original.className;
    visible.type = 'text';
    visible.dir = 'ltr';
    visible.placeholder = '۱۴۰۵/۱۰/۰۷';
    visible.autocomplete = 'off';
    visible.inputMode = 'numeric';
    visible.setAttribute('data-jdp', '');
    visible.setAttribute('data-jdp-only-date', '');
    if (original.max === new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Tehran', year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())) visible.setAttribute('data-jdp-max-date', 'today');
    visible.setAttribute('aria-label', original.getAttribute('aria-label') || original.closest('label')?.textContent.trim() || 'تاریخ شمسی');
    visible.required = original.required;
    visible.disabled = original.disabled;
    visible.readOnly = original.readOnly;
    if (original.id) { visible.id = original.id; original.id += '-iso'; }
    function sync() {
      const raw = digits(visible.value).trim();
      const iso = raw ? isoDate(raw) : '';
      let error = raw && !iso ? 'تاریخ شمسی معتبر وارد کنید.' : '';
      if (iso && ((original.min && iso < original.min) || (original.max && iso > original.max))) error = 'تاریخ خارج از محدوده مجاز است.';
      visible.setCustomValidity(error);
      visible.classList.toggle('is-invalid', !!error);
      original.value = error ? '' : iso;
    }
    function refresh() { visible.value = display(original.value); sync(); }
    original.dataset.jalaliReady = 'true';
    original.required = false;
    original.hidden = true;
    original.before(visible);
    refresh();
    visible.addEventListener('input', sync);
    visible.addEventListener('change', sync);
    original.form?.addEventListener('reset', () => setTimeout(refresh, 0));
  }
  function monthField(input) {
    const match = /^(\d{4})\/(\d{2})$/.exec(digits(input.value));
    if (!match) return;
    const wrapper = document.createElement('div');
    wrapper.className = 'sw-month-picker';
    const year = document.createElement('input');
    year.type = 'number'; year.className = 'sol-input'; year.min = '1000'; year.max = '1999'; year.required = true; year.value = match[1];
    year.setAttribute('aria-label', 'سال شمسی');
    const month = document.createElement('select');
    month.className = 'sol-select'; month.setAttribute('aria-label', 'ماه شمسی');
    ['فروردین','اردیبهشت','خرداد','تیر','مرداد','شهریور','مهر','آبان','آذر','دی','بهمن','اسفند'].forEach((name, i) => month.add(new Option(name, pad(i + 1))));
    month.value = match[2];
    const sync = () => { input.value = year.value + '/' + month.value; };
    year.addEventListener('input', sync); month.addEventListener('change', sync);
    wrapper.append(month, year); input.before(wrapper); input.type = 'hidden'; sync();
  }
  document.querySelectorAll('input[data-sw-jalali-iso]').forEach(decorate);
  document.querySelectorAll('input[data-sw-jalali-month]').forEach(monthField);
  // One listener for all existing pickers, including dynamic dialogs.
  document.addEventListener('focusin', e => {
    if (e.target.matches?.('input[data-jdp]')) e.target.value = digits(e.target.value);
  }, true);
  const today = Object.fromEntries(new Intl.DateTimeFormat('en-US-u-ca-persian-nu-latn', { timeZone: 'Asia/Tehran', year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(new Date()).map(x => [x.type, x.value]));
  jalaliDatepicker.startWatch({ time: false, persianDigits: true, autoHide: true, topSpace: 4, zIndex: 99999, autoReadOnlyInput: false, maxDate: 'attr', today: { year: +today.year, month: +today.month, day: +today.day } });
}());
