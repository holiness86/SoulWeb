(() => {
  function init(box) {
    const input = box.querySelector('[type=file]');
    const form = input.form;
    const drop = box.querySelector('.file-drop');
    const preview = box.querySelector('[data-preview]');
    const details = box.querySelector('[data-details]');
    const actions = box.querySelector('.file-actions');
    const error = box.querySelector('.file-error');
    const dismiss = box.querySelector('[data-dismiss]');
    const urlField = box.querySelector('[data-cover-url]');
    const removal = box.querySelector('[name=removeCoverImage]');
    const picker = urlField && form.querySelector('#mediaPicker');
    const original = urlField?.defaultValue || '';
    const types = input.accept.split(',');
    const maxMiB = Number(box.dataset.maxMib);
    let remote = original;
    let accepted = input.files;
    let objectUrl;

    function render() {
      const file = input.files[0];
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      objectUrl = file?.type.startsWith('image/') ? URL.createObjectURL(file) : '';
      const src = file ? objectUrl : remote;
      if (src) preview.src = src;
      else preview.removeAttribute('src');
      preview.hidden = !src;
      const selectedUrl = file ? '' : remote;
      if (picker) {
        picker.value = selectedUrl;
        if (picker.selectedIndex < 0) picker.selectedIndex = 0;
      }
      if (urlField) {
        urlField.value = selectedUrl;
        urlField.disabled = !selectedUrl || selectedUrl === original;
        removal.disabled = !!file || !!remote || !original;
      }
      actions.hidden = !file && !remote;
      input.required = box.dataset.required === 'true' && !selectedUrl;
      if (file) {
        const size = file.size < 1024 ? file.size.toLocaleString('fa-IR') + ' بایت'
          : (file.size / 1024).toLocaleString('fa-IR', { maximumFractionDigits: 1 }) + ' کیلوبایت';
        details.textContent = file.name + ' · ' + size;
      } else {
        details.textContent = remote ? (remote === original ? 'تصویر فعلی' : picker.selectedOptions[0].textContent) : '';
      }
    }

    function report(message = '') {
      error.textContent = message;
      input.setCustomValidity(message);
      input.setAttribute('aria-invalid', String(!!message));
      dismiss.hidden = !message;
    }
    function changed() {
      accepted = input.files;
      report();
      render();
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
    function select(files) {
      if (!files.length) return;
      const file = files[0];
      let message = '';
      if (files.length > 1) message = 'برای این فیلد فقط یک فایل انتخاب کنید.';
      else if (!types.some(type => type.endsWith('/*') ? file.type.startsWith(type.slice(0, -1)) : type === file.type))
        message = 'نوع فایل مجاز نیست. ' + drop.querySelector('small').textContent;
      else if (maxMiB && file.size >= maxMiB * 1024 * 1024)
        message = 'حجم فایل باید کمتر از ' + maxMiB.toLocaleString('fa-IR') + ' مگابایت باشد.';
      if (message) {
        input.files = accepted;
        report(message);
        return;
      }
      input.files = files;
      changed();
    }

    input.addEventListener('change', () => {
      if (input.files.length) select(input.files);
      else input.files = accepted;
    });
    box.querySelector('[data-replace]').addEventListener('click', () => input.click());
    box.querySelector('[data-remove]').addEventListener('click', () => {
      if (input.files.length) input.value = '';
      else remote = remote === original ? '' : original;
      changed();
      input.focus();
    });
    dismiss.addEventListener('click', () => { report(); input.focus(); });
    if (picker) picker.addEventListener('change', () => {
      remote = picker.value || original;
      input.value = '';
      const alt = form.elements.coverImageAlt;
      if (picker.value && !alt.value) alt.value = picker.selectedOptions[0].dataset.alt;
      changed();
    });
    box.addEventListener('dragover', event => {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      drop.classList.add('is-over');
    });
    box.addEventListener('dragleave', event => {
      if (!box.contains(event.relatedTarget)) drop.classList.remove('is-over');
    });
    box.addEventListener('drop', event => {
      event.preventDefault();
      drop.classList.remove('is-over');
      select(event.dataTransfer.files);
    });
    input.addEventListener('invalid', event => {
      event.preventDefault();
      if (input.validity.valueMissing && !input.validity.customError) {
        error.textContent = 'یک فایل انتخاب کنید.';
        input.setAttribute('aria-invalid', 'true');
      }
      input.focus();
    });
    form.addEventListener('submit', event => {
      if (input.checkValidity()) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    }, true);
    form.addEventListener('reset', () => queueMicrotask(() => {
      remote = original;
      accepted = input.files;
      report();
      render();
    }));
    render();
  }

  function bindEditor(quill, dialog) {
    const form = dialog.querySelector('form');
    const input = form.querySelector('[type=file]');
    const toolbar = quill.getModule('toolbar');
    let range;
    let reader;
    toolbar.container.querySelector('.ql-image').setAttribute('aria-label', 'درج تصویر در متن');
    toolbar.addHandler('image', () => {
      range = quill.getSelection(true);
      dialog.showModal();
      input.focus();
    });
    form.querySelector('[data-cancel]').onclick = () => dialog.close();
    dialog.addEventListener('close', () => {
      if (reader?.readyState === FileReader.LOADING) reader.abort();
      form.reset();
      quill.focus();
    });
    form.addEventListener('submit', event => {
      event.preventDefault();
      if (reader?.readyState === FileReader.LOADING) return;
      const file = input.files[0];
      reader = new FileReader();
      reader.onload = () => {
        if (!dialog.open || input.files[0] !== file) return;
        const Delta = Quill.import('delta');
        quill.updateContents(new Delta().retain(range.index).delete(range.length).insert({ image: reader.result }), 'user');
        quill.setSelection(range.index + 1, 0, 'silent');
        dialog.close();
      };
      reader.onerror = () => { form.querySelector('.file-error').textContent = 'خواندن فایل انجام نشد.'; };
      reader.readAsDataURL(file);
    });
  }

  document.querySelectorAll('[data-file-box]').forEach(init);
  window.SWFileBox = { bindEditor };
})();
