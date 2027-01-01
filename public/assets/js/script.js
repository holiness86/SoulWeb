// Progressive enhancement: the same form submits and keeps its context without JavaScript.
(() => {
  const form=document.querySelector('.contact-form')
  if(!form)return
  const fields=[...form.querySelectorAll('[required],input[type=email]')]
  const button=form.querySelector('button[type=submit]')
  const notice=form.querySelector('[role=status]'), noticeText=notice.querySelector('[data-notice-text]')
  const ref=notice.querySelector('[data-reference]'), refNumber=notice.querySelector('[data-reference-number]')
  const phoneKey=value=>String(value||'').replace(/[۰-۹]/g,c=>String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c)))
    .replace(/[٠-٩]/g,c=>String('٠١٢٣٤٥٦٧٨٩'.indexOf(c))).replace(/[\s()-]/g,'')
  function validate(field){
    const value=field.value.trim()
    let error=''
    if(field.required&&!value)error='این بخش را تکمیل کنید.'
    else if(field.name==='phone'&&value&&!/^\+?\d{7,15}$/.test(phoneKey(value)))error='شماره تماس معتبر وارد کنید.'
    else if(field.name==='email'&&value&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))error='ایمیل را بررسی کنید.'
    field.setCustomValidity(error)
    const valid=field.validity.valid
    field.classList.toggle('is-invalid',!valid)
    field.setAttribute('aria-invalid',String(!valid))
    return valid
  }
  function show(message,state,reference=''){
    notice.dataset.state=state
    if(noticeText)noticeText.textContent=message
    else notice.textContent=message+(reference?' · شماره پیگیری: '+reference:'')
    if(ref&&refNumber){ref.hidden=!reference;refNumber.textContent=reference}
  }
  function pending(value){
    button.disabled=value;button.setAttribute('aria-busy',String(value))
    button.querySelector('.spinner-border').hidden=!value
    button.querySelector('[data-submit]').textContent=value?'در حال ثبت درخواست…':'ثبت درخواست مشاوره'
  }
  for(const field of fields){
    field.addEventListener('blur',()=>validate(field))
    field.addEventListener('input',()=>{
      if(field.hasAttribute('aria-invalid'))validate(field)
      if(!button.disabled)show('','')
    })
  }
  form.addEventListener('submit',async event=>{
    event.preventDefault()
    if(button.disabled)return
    const invalid=fields.filter(field=>!validate(field))
    if(invalid.length){show('لطفا اطلاعات مشخص شده را بررسی کنید.','error');const details=invalid[0].closest('details');if(details)details.open=true;invalid[0].focus();return}
    if(!navigator.onLine)return show('اتصال اینترنت برقرار نیست. متن شما حفظ شده است.','error')
    const body=new URLSearchParams(new FormData(form))
    pending(true);show('در حال ثبت درخواست…','loading')
    try{
      const response=await fetch(form.action,{method:'POST',headers:{Accept:'application/json'},body})
      const result=await response.json().catch(()=>({}))
      if(!response.ok||!result.success)return show(result.message||(response.status===429?'تعداد درخواست ها زیاد است. کمی بعد دوباره تلاش کنید.':'پیام ثبت نشد. دوباره تلاش کنید.'),'error')
      // Clear only the submitted fields, not any new text typed during the request or context from the chosen service.
      if(body.toString()===new URLSearchParams(new FormData(form)).toString()){
        for(const field of fields){if(field.type==='checkbox')field.checked=false;else field.value='';field.classList.remove('is-invalid');field.removeAttribute('aria-invalid');field.setCustomValidity('')}
      }
      show(result.message||'پیام دریافت شد.','success',result.reference||'')
    }catch{show('ثبت پیام تایید نشد. متن شما در فرم باقی مانده است؛ اتصال اینترنت را بررسی کنید.','error')}
    finally{pending(false)}
  })
  form.noValidate=true
})()
