/* Progressive UI enhancements for the existing admin components; no API calls. */
(function () {
  'use strict';
  const d = document, mobile = matchMedia('(max-width:767.98px)');
  const fa = n => Number(n).toLocaleString('fa-IR');
  function node(tag, cls, text) {
    const e = d.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    return e;
  }
  function icon(name) {
    const i = node('i', 'bi ' + name); i.setAttribute('aria-hidden', 'true'); return i;
  }
  function button(cls, label, ico) {
    const b = node('button', cls); b.type = 'button';
    if (ico) b.append(icon(ico)); b.append(d.createTextNode(label)); return b;
  }
  function filterSheet(bar, index) {
    if (typeof HTMLDialogElement === 'undefined' || !HTMLDialogElement.prototype.showModal) return;
    // Keep actual inputs, event listeners, names and form association. Only move filters, not search/view controls.
    const chips = Array.from(bar.querySelectorAll(':scope > .filter-chip[data-filter], :scope > .filter-chip[data-status], :scope > .filter-chip[data-cat]'));
    const selects = Array.from(bar.querySelectorAll('select'));
    if (!chips.length && !selects.length) return;
    const form = bar.matches('form') ? bar : null;
    const places = new Map();
    const sheet = node('dialog', 'sw-filter-sheet'); sheet.id = 'sw-filter-sheet-' + index;
    const title = node('h2', 'panel-title', 'فیلتر و مرتب سازی'); title.id = sheet.id + '-title'; sheet.setAttribute('aria-labelledby', title.id);
    const opener = button('btn-ghost-sm sw-filter-opener', 'فیلترها', 'bi-sliders');
    opener.setAttribute('aria-haspopup', 'dialog'); opener.setAttribute('aria-controls', sheet.id); opener.setAttribute('aria-expanded', 'false');
    const badge = node('span', 'sw-filter-count'); badge.hidden = true; opener.append(badge);
    const head = node('div', 'sw-filter-head'), x = button('btn-icon', '', 'bi-x-lg'); x.setAttribute('aria-label', 'بستن فیلترها');
    head.append(title, x);
    const content = node('div', 'sw-filter-content'), chipGroup = node('div', 'sw-filter-chips');
    if (chips.length) { const h = node('p', 'sol-label', 'وضعیت یا دسته'); content.append(h, chipGroup); }
    const selectGroup = node('div', 'sw-filter-fields'); content.append(selectGroup);
    const foot = node('div', 'sw-filter-foot');
    const reset = button('btn-ghost-sm', 'پاک کردن فیلترها', 'bi-arrow-counterclockwise');
    const done = button('btn-sol-sm', 'نمایش نتایج', 'bi-check-lg');
    foot.append(reset, done); sheet.append(head, content, foot);
    const target = bar.querySelector('.tools') || bar;
    target.append(opener); bar.append(sheet);
    function count() {
      const active = chips.filter(c => c.classList.contains('active') && ![c.dataset.filter,c.dataset.status,c.dataset.cat].includes('all')).length
        + selects.filter(s => s.selectedIndex > 0).length;
      badge.hidden = !active; badge.textContent = fa(active);
      opener.setAttribute('aria-label', active ? 'فیلترها، ' + fa(active) + ' فیلتر فعال' : 'فیلترها');
    }
    function clearFilters() {
      const all = chips.find(c => [c.dataset.filter,c.dataset.status,c.dataset.cat].includes('all'));
      if (all && !all.classList.contains('active')) all.click();
      selects.forEach(s => { if (s.selectedIndex !== 0 && s.options.length) { s.selectedIndex = 0; s.dispatchEvent(new Event('change', {bubbles:true})); } });
      count();
    }
    function mount() {
      if (!mobile.matches) {
        if (sheet.open) sheet.close();
        places.forEach((place, control) => { const parent=place.parentElement; place.replaceWith(control); parent?.classList.remove('sw-filter-slot'); });
        places.clear(); opener.hidden = true; bar.classList.remove('sw-filter-enhanced'); return;
      }
      if (places.size) return;
      [...chips,...selects].forEach(control => {
        const mark = d.createComment('filter position'); control.before(mark); places.set(control, mark);
        if (form && control.parentElement !== bar) control.parentElement.classList.add('sw-filter-slot');
        if (chips.includes(control)) chipGroup.append(control);
        else {
          const field = node('label','sol-label',control.getAttribute('aria-label') || 'انتخاب فیلتر');
          field.append(control); selectGroup.append(field);
        }
      });
      opener.hidden = false; bar.classList.add('sw-filter-enhanced'); count();
    }
    // Preserve a single control per filter even after resizing; empty wrappers are removed on restore.
    function update() { if (!mobile.matches) { mount(); selectGroup.replaceChildren(); } else mount(); }
    opener.addEventListener('click', () => { count(); sheet.showModal(); opener.setAttribute('aria-expanded','true'); });
    x.addEventListener('click', () => sheet.close());
    done.addEventListener('click', () => { sheet.close(); if (form) form.requestSubmit(); });
    reset.addEventListener('click', clearFilters);
    sheet.addEventListener('close', () => { opener.setAttribute('aria-expanded','false'); count(); if (!opener.hidden) opener.focus(); });
    sheet.addEventListener('click', e => { if (e.target === sheet) { const rect=sheet.getBoundingClientRect(); if(e.clientY<rect.top || e.clientY>rect.bottom || e.clientX<rect.left || e.clientX>rect.right) sheet.close(); } });
    bar.addEventListener('change', count); bar.addEventListener('click', () => queueMicrotask(count));
    mobile.addEventListener('change', update); update();
    // Clear only the page's own filters/search when a known empty-search state is visible.
    const empty = d.querySelector('#blogNoMatch,#revNoMatch,#portNoMatch,#invNoMatch,#clientsNoMatch,#taskNoMatch');
    const emptyBox = empty && (empty.matches('.sw-empty') ? empty : empty.querySelector('.sw-empty'));
    if (emptyBox && !form) {
      const clear = button('btn-ghost-sm sw-empty-reset','پاک کردن جستجو و فیلترها','bi-arrow-counterclockwise');
      emptyBox.append(clear);
      clear.addEventListener('click', () => {
        bar.querySelectorAll('input[type=search]').forEach(s => { s.value=''; s.dispatchEvent(new Event('input',{bubbles:true})); });
        clearFilters();
      });
    }
  }
  function mobileNav() {
    const sidebar = d.querySelector('.sidebar-nav'), toggle = d.querySelector('#sidebarToggle');
    if (!sidebar || !toggle) return;
    const nav = node('nav','sw-mobile-nav'); nav.setAttribute('aria-label','دسترسی سریع');
    const links = [...sidebar.querySelectorAll('a.nav-item-sol')];
    const priority = ['/sw-admin/','/sw-admin/tasks','/sw-admin/projects','/sw-admin/clients','/sw-admin/invoices','/sw-admin/tickets','/sw-admin/dailyreports'];
    const picked = priority.map(h=>links.find(a=>a.getAttribute('href')===h)).filter(Boolean).slice(0,4);
    picked.forEach(source => {
      const a = node('a','sw-mobile-link'); a.href=source.getAttribute('href');
      const i=source.querySelector('.nav-icon i'); if(i) { const cloned=i.cloneNode(true); cloned.setAttribute('aria-hidden','true'); a.append(cloned); }
      a.append(node('span','',source.querySelector('.nav-text')?.textContent.trim() || source.textContent.trim()));
      if(source.classList.contains('active')) { a.classList.add('active'); a.setAttribute('aria-current','page'); }
      nav.append(a);
    });
    const more = button('sw-mobile-link','بیشتر','bi-grid'); more.setAttribute('aria-label','نمایش همه بخش های پنل'); more.addEventListener('click',()=>toggle.click());
    if (!nav.querySelector('.sw-mobile-link.active')) more.classList.add('active');
    nav.append(more); d.body.append(nav); d.body.classList.add('sw-has-mobile-nav');
    function revealSection() {
      const active=sidebar.querySelector('.nav-item-sol.active');
      if(!active)return;
      const area=sidebar.getBoundingClientRect(), rect=active.getBoundingClientRect();
      if(rect.top<area.top||rect.bottom>area.bottom)sidebar.scrollTop+=rect.top-area.top-Math.max(24,area.height*.28);
    }
    requestAnimationFrame(revealSection);
    new MutationObserver(()=>{if(d.body.classList.contains('sidebar-open'))requestAnimationFrame(revealSection)}).observe(d.body,{attributes:true,attributeFilter:['class']});
  }
  function directCreate() {
    if (new URLSearchParams(location.search).get('create') !== '1') return;
    const path=location.pathname.replace(/\/$/,'');
    const ids={'/sw-admin/clients':'newClientBtn','/sw-admin/projects':'newProjectBtn','/sw-admin/invoices':'newInvoiceBtn'};
    const trigger=d.getElementById(ids[path] || '');
    if (!trigger || trigger.disabled || trigger.hidden || trigger.getClientRects().length===0) return;
    const modal=d.getElementById(trigger.dataset.modalOpen);
    if (!modal || !modal.querySelector('form button[type=submit]:not(:disabled)')) return;
    const url=new URL(location.href); url.searchParams.delete('create'); history.replaceState(null,'',url.pathname+url.search+url.hash);
    trigger.click();
  }
  function sortTables() {
    const normal = v => String(v || '').replace(/٫/g,'.').replace(/٬/g,'').replace(/[۰-۹]/g,c=>String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c))).replace(/[٠-٩]/g,c=>String('٠١٢٣٤٥٦٧٨٩'.indexOf(c)));
    const collator = new Intl.Collator('fa',{numeric:true,sensitivity:'base'});
    d.querySelectorAll('table[data-sw-sortable]').forEach(table=>{
      const tbody=table.tBodies[0]; if(!tbody || table.tBodies.length!==1) return;
      const headers=[...table.tHead.rows[0].cells];
      const picker=node('select','sol-select sw-mobile-sort');
      picker.setAttribute('aria-label','مرتب سازی جدول');
      picker.append(new Option('مرتب سازی جدول',''));
      function sort(index,direction) {
        const kind=headers[index].dataset.sortType;
        headers.filter(h=>h.dataset.sortType).forEach(h=>{
          h.setAttribute('aria-sort','none');
          const i=h.querySelector('.sw-sort-button i'); if(i) i.className='bi bi-arrow-down-up';
        });
        const th=headers[index]; th.setAttribute('aria-sort',direction===1?'ascending':'descending');
        th.querySelector('.sw-sort-button i').className='bi '+(direction===1?'bi-sort-up':'bi-sort-down');
        const rows=[...tbody.rows].filter(row=>row.cells.length===headers.length && !row.querySelector('.sw-empty'));
        const value=row=>normal(row.cells[index].dataset.sortValue || row.cells[index].textContent.trim());
        rows.sort((a,b)=>{
          let av=value(a),bv=value(b);
          if(kind==='number')return direction*((Number(av.replace(/[^\d.-]/g,''))||0)-(Number(bv.replace(/[^\d.-]/g,''))||0));
          return direction*collator.compare(av,bv);
        });
        const before=[...tbody.rows].find(r=>!rows.includes(r)) || null;
        rows.forEach(r=>tbody.insertBefore(r,before));
        picker.value=index+':'+direction;
      }
      headers.forEach((th,index)=>{
        const kind=th.dataset.sortType; if(!kind) return;
        const label=th.textContent.trim(), b=button('sw-sort-button',label,'bi-arrow-down-up');
        th.setAttribute('aria-sort','none'); th.replaceChildren(b);
        b.addEventListener('click',()=>sort(index,th.getAttribute('aria-sort')==='ascending'?-1:1));
        picker.append(new Option(label+' · صعودی',index+':1'), new Option(label+' · نزولی',index+':-1'));
      });
      if(picker.options.length>1) {
        const wrap=table.parentElement;
        const mobileTools=node('div','sw-mobile-sort-wrap');
        mobileTools.append(picker); wrap.before(mobileTools);
        picker.addEventListener('change',()=>{if(!picker.value)return;const [index,direction]=picker.value.split(':').map(Number);sort(index,direction);});
      }
    });
  }
  function focusLinkedRecord() {
    const id=location.hash.slice(1);
    if(!/^[a-f0-9]{24}$/i.test(id))return;
    const fields={'/sw-admin/projects':'projectSearch','/sw-admin/portfolio':'portSearch','/sw-admin/blog':'blogSearch'};
    const fieldId=fields[location.pathname.replace(/\/$/,'')];
    if(!fieldId)return;
    const candidates=[...d.querySelectorAll('[data-id]')].filter(row=>row.dataset.id===id);
    if(!candidates.length)return;
    const field=d.getElementById(fieldId);
    if(field && candidates[0].dataset.title){field.value=candidates[0].dataset.title;field.dispatchEvent(new Event('input',{bubbles:true}));}
    setTimeout(()=>{
      const target=candidates.find(row=>row.getClientRects().length>0 && !row.closest('[hidden]'));
      if(!target)return;
      target.classList.add('sw-record-highlight');
      target.scrollIntoView({block:'center',behavior:matchMedia('(prefers-reduced-motion:reduce)').matches?'auto':'smooth'});
      setTimeout(()=>target.classList.remove('sw-record-highlight'),3500);
    },220);
  }
  d.addEventListener('DOMContentLoaded',()=>{
    d.querySelectorAll('.page-content .filter-bar,.page-content .sw-toolbar,form[data-sw-filter-form]').forEach(filterSheet);
    mobileNav(); sortTables(); setTimeout(directCreate,0); setTimeout(focusLinkedRecord,0);
    addEventListener('hashchange',focusLinkedRecord);
    d.querySelectorAll('.nav-item-sol.active').forEach(a=>a.setAttribute('aria-current','page'));
    d.querySelectorAll('.sw-empty[id]').forEach(e=>e.setAttribute('role','status'));
  });
}());
