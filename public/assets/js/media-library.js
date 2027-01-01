(() => {
  const dialog = document.querySelector('#media-dialog');
  const get = selector => dialog.querySelector(selector);
  const tabs = [...dialog.querySelectorAll('[role=tab]')];
  const grid = get('[data-grid]');
  const search = get('[data-search]');
  const upload = get('[type=file]');
  const drop = upload.closest('label');
  const progress = get('[data-progress]');
  const error = get('#upload-error');
  const confirm = get('[data-confirm]');
  const summary = get('[data-selection]');
  const status = get('[data-list-status]');
  const policies = JSON.parse(dialog.dataset.profiles);
  let session;

  function tab(index, focus = false) {
    tabs.forEach((button, i) => {
      button.setAttribute('aria-selected', String(i === index));
      button.tabIndex = i === index ? 0 : -1;
      get('#' + button.getAttribute('aria-controls')).hidden = i !== index;
    });
    if (index === 0 && session && !session.loaded && !session.loading) load(session);
    if (focus) tabs[index].focus();
  }
  tabs.forEach((button, index) => {
    button.onclick = () => tab(index);
    button.onkeydown = event => {
      if (tabs[1].hidden || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      tab(event.key === 'Home' ? 0 : event.key === 'End' ? 1 : 1 - index, true);
    };
  });

  function violation(item, policy) {
    const type = item.mimeType || '';
    if (!(policy.accept === 'image/*' ? type.startsWith('image/') : policy.accept.split(',').includes(type)))
      return 'این بخش از این قالب فایل پشتیبانی نمی‌کند.';
    if (item.size > policy.maxMiB * 1024 * 1024)
      return 'حجم فایل باید کمتر از ' + policy.maxMiB.toLocaleString('fa-IR') + ' مگابایت باشد.';
    return '';
  }
  const isVideo = item => item?.mimeType === 'video/mp4';
  const videoUrl = value => /^\/uploads\/media\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.mp4$/i.test(value || '');
  const posterUrl = value => /^\/uploads\/(?:media|blog|portfolio|banners)\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:webp|jpe?g|png|gif|avif)$/i.test(value || '');
  const nameOf = item => item.originalName || item.filename || 'رسانه فعلی';
  function itemViolation(item) {
    if (session.poster && !posterUrl(item.url)) return 'برای کاور ویدیو یک تصویر جدید در کتابخانه بارگذاری کنید.';
    if (session.field === 'banners' && (!item._id || !/^\/uploads\/(?:media|blog|portfolio|banners)\/[a-f\d-]+\.(jpg|png|webp|gif)$/i.test(item.url || ''))) {
      return 'این تصویر قدیمی برای بنر مناسب نیست؛ نسخه جدید را در کتابخانه بارگذاری کنید.'
    }
    return violation(item, session.policy)
  }
  function allowed(item) {
    if (session.field === 'blogVideo') return isVideo(item) && videoUrl(item.url) && !itemViolation(item);
    if (isVideo(item)) return false;
    return item.url === session.original || ['team', 'media'].includes(session.field) || !itemViolation(item);
  }
  function select(item) {
    session.selected = item;
    confirm.disabled = !item || session.uploading;
    summary.textContent = item ? 'انتخاب‌شده: ' + nameOf(item) : 'فایلی انتخاب نشده است.';
    for (const tile of grid.children) tile.setAttribute('aria-pressed', String(tile.dataset.url === item?.url));
  }
  function render() {
    const term = search.value.trim().toLocaleLowerCase('fa');
    const items = [...session.items.values()].filter(item =>
      [nameOf(item), item.title, item.alt, item.caption, item.description].some(value => value?.toLocaleLowerCase('fa').includes(term)));
    const fragment = document.createDocumentFragment();
    get('[data-more]').hidden = session.limit >= items.length;
    for (const item of items.slice(0, session.limit)) {
      const tile = document.createElement('button');
      tile.type = 'button';
      tile.className = 'media-choice';
      tile.dataset.url = item.url;
      tile.setAttribute('aria-pressed', String(session.selected?.url === item.url));
      const img = document.createElement(isVideo(item) ? 'video' : 'img');
      if (isVideo(item)) {
        img.preload = 'metadata';
        img.muted = true;
        img.playsInline = true;
        img.setAttribute('aria-label', item.title || 'پیش نمایش ویدیو');
        img.className = 'media-video-thumb';
      } else {
        img.alt = item.alt || '';
        img.decoding = 'async';
        img.loading = 'lazy';
      }
      img.src = item.url;
      const title = document.createElement('span');
      title.textContent = item.title || nameOf(item);
      tile.title = nameOf(item);
      const mark = document.createElement('i');
      mark.className = 'bi bi-check-circle-fill';
      mark.setAttribute('aria-hidden', 'true');
      tile.append(img, title, mark);
      if (!allowed(item)) {
        tile.disabled = true;
        const reason = document.createElement('small');
        reason.textContent = itemViolation(item);
        tile.append(reason);
      }
      fragment.append(tile);
    }
    grid.replaceChildren(fragment);
    status.textContent = session.loading ? 'در حال دریافت رسانه‌ها…' : session.loadError ||
      (items.length ? '' : term ? 'فایلی با این مشخصات پیدا نشد.' : 'هنوز فایلی در این بخش نیست.');
    get('[data-retry]').hidden = !session.loadError;
  }
  async function load(state) {
    state.loading = true;
    state.loaded = true;
    state.loadError = '';
    render();
    try {
      const response = await fetch('/sw-admin/api/media' + (state.field === 'blogVideo' ? '?kind=video' : ''), { signal: state.abort.signal });
      if (!response.ok || response.redirected) throw Error();
      const items = await response.json();
      if (session !== state) return;
      const fetched = new Map(items.map(item => [item.url, item]));
      for (const [url, item] of state.items) {
        if (!fetched.has(url)) fetched.set(url, item);
      }
      state.items = fetched;
      if (state.selected) state.selected = state.items.get(state.selected.url);
    } catch {
      if (session === state) state.loadError = 'کتابخانه باز نشد. اتصال اینترنت و ورود به پنل را بررسی کنید.';
    } finally {
      if (session === state) {
        state.loading = false;
        render();
        if (!state.uploading) select(state.selected);
      }
    }
  }
  function open(field, current, onConfirm, firstTab = 0, poster = false) {
    const policy = policies[field];
    session = { field, policy, poster, onConfirm, limit: 30, original: current?.url, selected: current,
      items: new Map(current ? [[current.url, current]] : []), abort: new AbortController(), uploading: false };
    search.value = upload.value = error.textContent = '';
    get('[data-address]').hidden = field !== 'team';
    get('[data-address]').open = false;
    get('[data-url-input]').value = get('[data-url-error]').textContent = '';
    get('[data-metadata]').hidden = field !== 'media' && field !== 'blogVideo';
    const video = field === 'blogVideo';
    tabs[0].textContent = poster ? 'کاور ویدیو از کتابخانه' : video ? 'کتابخانه ویدیوها' : 'کتابخانه تصاویر';
    tabs[1].textContent = video ? 'بارگذاری ویدیو' : 'بارگذاری تصویر';
    get('[data-search]').closest('label').querySelector('.sol-label').textContent = video ? 'جست‌وجوی ویدیوها' : 'جست‌وجوی تصاویر';
    get('[data-upload-label]').textContent = video ? 'ویدیو را اینجا رها کنید یا از دستگاهتان انتخاب کنید' : 'تصویر را اینجا رها کنید یا از دستگاهتان انتخاب کنید';
    upload.setAttribute('aria-label', video ? 'بارگذاری ویدیو' : 'بارگذاری تصویر');
    get('[data-metadata]').querySelectorAll('input').forEach(input => { input.value = ''; });
    tabs[1].hidden = field === 'banners' && dialog.dataset.bannerUpload === 'false';
    upload.accept = policy.accept;
    upload.disabled = false;
    progress.hidden = true;
    drop.classList.remove('is-over');
    const formats = policy.accept === 'image/*' ? 'فایل تصویر' : policy.accept.replaceAll('image/', '').replaceAll('video/', '').toUpperCase().split(',').join('، ');
    get('#upload-hint').textContent = formats + ' · کمتر از ' + policy.maxMiB.toLocaleString('fa-IR') + ' مگابایت';
    tab(firstTab);
    select(current);
    dialog.showModal();
    tabs[firstTab].focus();
  }
  search.oninput = () => { session.limit = 30; render(); };
  get('[data-more]').onclick = () => { session.limit += 30; render(); };
  document.addEventListener('sw:undo', event => {
    const result = event.detail;
    if (!dialog.open || !session || result.model !== 'Media' || result.operation !== 'create') return;
    const item = [...session.items.values()].find(media => media._id === result.key);
    if (!item) return;
    session.items.delete(item.url);
    if (session.selected?.url === item.url) select(null);
    render();
    document.dispatchEvent(new CustomEvent('media-upload-undone', { detail: item }));
    event.preventDefault();
  });
  grid.onclick = event => {
    const tile = event.target.closest('button');
    if (tile && !tile.disabled) select(session.items.get(tile.dataset.url));
  };
  get('[data-retry]').onclick = () => load(session);
  get('[data-use-url]').onclick = () => {
    const url = get('[data-url-input]').value.trim();
    const relative = /^\/(?!\/)[^\s\\]*$/.test(url);
    let valid = relative;
    if (/^https?:\/\/[^\s\\]+$/i.test(url)) {
      try { valid = Boolean(new URL(url).hostname); } catch { valid = false; }
    }
    get('[data-url-error]').textContent = valid ? '' : 'یک نشانی وب یا مسیر تصویر در سایت وارد کنید.';
    if (!valid) return;
    const item = session.items.get(url) || { url, originalName: url };
    session.items.set(url, item);
    select(item);
    search.value = '';
    render();
  };
  dialog.querySelectorAll('[data-close]').forEach(button => button.onclick = () => dialog.close());
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    session?.abort.abort();
    session = null;
  });
  confirm.onclick = () => {
    const { selected, onConfirm } = session;
    if (!selected || confirm.disabled) return;
    dialog.close();
    onConfirm(selected);
  };

  function send(file, state) {
    const data = new FormData();
    data.set('file', file);
    if (state.field === 'media' || state.field === 'blogVideo') {
      data.set('title', get('[data-title]').value);
      data.set('caption', get('[data-caption]').value);
      data.set('alt', get('[data-alt]').value);
      data.set('description', get('[data-description]').value);
    }
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/sw-admin/api/media?field=' + state.field);
      xhr.responseType = 'json';
      xhr.upload.onprogress = event => {
        if (state === session && event.lengthComputable) progress.value = Math.round(event.loaded * 100 / event.total);
      };
      xhr.onload = () => {
        if (xhr.status === 201 && xhr.response?.url) {
          window.SW.responseNotice(xhr.getResponseHeader('X-SW-Notice'));
          resolve(xhr.response);
        }
        else reject(Error(xhr.response?.message || 'تصویر بارگذاری نشد. اتصال اینترنت و ورود به پنل را بررسی کنید.'));
      };
      xhr.onerror = () => reject(Error('ارتباط با سرور برقرار نشد. دوباره تلاش کنید.'));
      xhr.send(data);
    });
  }
  async function uploadFiles(files) {
    const state = session;
    if (!state || state.uploading || !files.length) return;
    const file = files[0];
    const message = files.length > 1 ? 'فقط یک فایل انتخاب کنید.' :
      violation({ mimeType: file.type, size: file.size }, state.policy);
    upload.value = '';
    error.textContent = message;
    if (message) return window.SW.island(message, { type: 'error' });
    if (!await SW.confirm({ title: state.field === 'blogVideo' ? 'بارگذاری ویدیو' : 'بارگذاری تصویر', text: '«' + file.name + '» به کتابخانه اضافه شود؟', ok: 'بارگذاری', danger: false }) || state !== session) return;
    state.uploading = upload.disabled = confirm.disabled = true;
    progress.value = 0;
    progress.hidden = false;
    summary.textContent = 'در حال بارگذاری ' + file.name + '…';
    try {
      const item = await send(file, state);
      document.dispatchEvent(new CustomEvent('media-uploaded', { detail: item }));
      // A completed upload belongs to the library even if its originating dialog was closed.
      if (session === state && state.field === 'media') {
        dialog.close();
        state.onConfirm(item);
        return;
      }
      if (session) {
        if (session === state || (session.field === 'blogVideo') === isVideo(item)) session.items = new Map([[item.url, item], ...session.items]);
        render();
      }
      if (session !== state) return;
      if (state.poster && !posterUrl(item.url)) {
        select(null);
        error.textContent = itemViolation(item);
        return;
      }
      search.value = '';
      select(item);
      render();
      tab(0, true);
      summary.textContent = 'بارگذاری شد. انتخاب فایل را تأیید کنید: ' + nameOf(item);
    } catch (err) {
      if (session === state) {
        select(state.selected);
        error.textContent = err.message;
      }
      window.SW.island(err.message, { type: 'error' });
    } finally {
      state.uploading = false;
      if (session === state) {
        progress.hidden = true;
        upload.disabled = false;
        confirm.disabled = !state.selected;
      }
    }
  }
  upload.onchange = () => uploadFiles(upload.files);
  drop.ondragover = event => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    drop.classList.add('is-over');
  };
  drop.ondragleave = event => { if (!drop.contains(event.relatedTarget)) drop.classList.remove('is-over'); };
  drop.ondrop = event => {
    event.preventDefault();
    drop.classList.remove('is-over');
    uploadFiles(event.dataTransfer.files);
  };

  function bindField(box) {
    const trigger = box.querySelector('[data-open]');
    const value = box.querySelector('[data-url]');
    const detach = box.querySelector('[data-detach]');
    const img = box.querySelector('img');
    const remove = box.querySelector('[data-remove]');
    const error = box.querySelector('.file-error');
    let original = box.dataset.original;
    box.addEventListener('media:reset', event => {
      original = event.detail || '';
      apply(original ? {url: original} : null);
    });
    const initial = img.getAttribute('src');
    let current = initial ? { url: initial } : null;
    function apply(item) {
      current = item;
      const url = item?.url || '';
      value.value = url === original ? '' : url;
      value.disabled = !value.value;
      detach.disabled = !!url || !original;
      if (url) img.src = url;
      else img.removeAttribute('src');
      img.hidden = remove.hidden = !url;
      trigger.querySelector('i').hidden = !!url;
      trigger.querySelector('[data-action]').textContent = url ? 'جایگزینی تصویر' : 'انتخاب تصویر';
      const alt = value.form.elements.coverImageAlt;
      if (alt && !alt.value && item?.alt) alt.value = item.alt;
      error.textContent = '';
      value.dispatchEvent(new Event('input', { bubbles: true }));
    }
    trigger.onclick = () => open(box.dataset.mediaField, current, apply);
    remove.onclick = async () => {
      if (!await SW.confirm({ title: 'حذف تصویر از این بخش', text: 'تصویر فقط از این فرم حذف شود؟ فایل در کتابخانه می‌ماند.', ok: 'حذف از فرم' })) return;
      apply(null); trigger.focus();
    };
    value.form.addEventListener('submit', event => {
      if (current || box.dataset.required !== 'true') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      error.textContent = 'تصویر شاخص را انتخاب کنید.';
      trigger.focus();
    }, true);
  }
  // Override Quill's default iframe video only on the blog form; use local MP4 playback.
  function registerBlogVideo() {
    const BlockEmbed = Quill.import('blots/block/embed');
    class BlogVideo extends BlockEmbed {
      static create(value) {
        const node = super.create();
        const src = typeof value === 'string' ? value : value?.src;
        if (videoUrl(src)) node.setAttribute('src', src);
        if (posterUrl(value?.poster)) node.setAttribute('poster', value.poster);
        node.setAttribute('controls', '');
        node.setAttribute('playsinline', '');
        node.setAttribute('preload', 'none');
        node.setAttribute('aria-label', String(value?.label || 'ویدیوی مقاله').slice(0,200));
        return node;
      }
      static value(node) { return { src: node.getAttribute('src'), label: node.getAttribute('aria-label'), poster: node.getAttribute('poster') }; }
    }
    BlogVideo.blotName = 'video';
    BlogVideo.tagName = 'VIDEO';
    BlogVideo.className = 'ql-blog-video';
    Quill.register(BlogVideo, true);
  }
  function bindPosters(quill) {
    const controls = document.createElement('div');
    controls.className = 'd-flex flex-wrap gap-2';
    quill.container.after(controls);
    const Delta = Quill.import('delta');
    function refresh() {
      controls.replaceChildren();
      quill.root.querySelectorAll('video.ql-blog-video').forEach((video, order) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'btn-ghost-sm';
        const label = video.hasAttribute('poster') ? 'تغییر کاور' : 'انتخاب کاور';
        button.textContent = label + ' ویدیوی ' + (order + 1).toLocaleString('fa-IR') + ' · ' + video.getAttribute('aria-label');
        button.onclick = () => open('editor', null, item => {
          if (!quill.root.contains(video) || !posterUrl(item.url)) return;
          const index = quill.getIndex(Quill.find(video));
          const op = quill.getContents(index, 1).ops[0];
          if (!op?.insert?.video) return;
          const value = { ...op.insert.video, poster: item.url };
          quill.updateContents(new Delta().retain(index).delete(1).insert({video:value}, op.attributes), 'user');
          controls.children[order]?.focus();
        }, 0, true);
        controls.append(button);
      });
    }
    refresh();
    quill.on('text-change', delta => {
      if (delta.ops.some(op => op.delete || op.insert?.video)) refresh();
    });
  }
  function bindEditor(quill) {
    const toolbar = quill.getModule('toolbar');
    toolbar.container.querySelector('.ql-image').setAttribute('aria-label', 'درج تصویر در متن');
    const videoButton = toolbar.container.querySelector('.ql-video');
    if (videoButton) {
      bindPosters(quill);
      videoButton.setAttribute('aria-label', 'درج ویدیو در متن');
      videoButton.title = 'درج ویدیو در متن';
      toolbar.addHandler('video', () => {
        const range = quill.getSelection(true);
        if (!range) return;
        open('blogVideo', null, item => {
          if (!allowedVideo(item)) return;
          const Delta = Quill.import('delta');
          quill.updateContents(new Delta().retain(range.index).delete(range.length).insert({video:{src:item.url,label:item.alt || item.title || 'ویدیوی مقاله'}}), 'user');
          quill.setSelection(range.index + 1, 0, 'silent');
          quill.focus();
        });
      });
    }
    toolbar.addHandler('image', () => {
      const range = quill.getSelection(true);
      open('editor', null, item => {
        const Delta = Quill.import('delta');
        quill.updateContents(new Delta().retain(range.index).delete(range.length).insert({ image: item.url }, item.alt ? { alt: String(item.alt).slice(0, 200) } : {}), 'user');
        quill.setSelection(range.index + 1, 0, 'silent');
        quill.focus();
      });
    });
  }
  document.querySelectorAll('[data-media-field]').forEach(bindField);
  function allowedVideo(item) { return isVideo(item) && videoUrl(item.url); }
  window.SWMedia = { open, bindEditor, registerBlogVideo };
})();
