(() => {
  document.querySelector('[data-cp-print]')?.addEventListener('click',()=>window.print())
  document.querySelectorAll('[data-cp-password]').forEach(button=>button.addEventListener('click',()=>{
    const input=document.getElementById(button.dataset.cpPassword);if(!input)return
    const show=input.type==='password';input.type=show?'text':'password';button.setAttribute('aria-pressed',String(show));button.setAttribute('aria-label',show?'پنهان کردن رمز عبور':'نمایش رمز عبور');button.querySelector('i').className=show?'bi bi-eye-slash':'bi bi-eye'
  }))
  document.querySelectorAll('[data-cp-copy]').forEach(button=>button.addEventListener('click',async()=>{
    const input=document.getElementById(button.dataset.cpCopy),status=document.querySelector('[data-cp-copy-status]');if(!input)return
    try{await navigator.clipboard.writeText(input.value);if(status)status.textContent='کد کپی شد.'}
    catch{input.focus();input.select();if(status)status.textContent='کد را از فیلد انتخاب و کپی کنید.'}
  }))
  for(const form of document.querySelectorAll('.cp-form')) {
    form.addEventListener('submit',()=>{
      const button=form.querySelector('button[type=submit],button:not([type])')
      if(button){button.disabled=true;button.setAttribute('aria-busy','true')}
    })
  }
  addEventListener('pageshow',()=>document.querySelectorAll('[aria-busy="true"]').forEach(button=>{button.disabled=false;button.removeAttribute('aria-busy')}))
})()
