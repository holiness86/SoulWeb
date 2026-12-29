document.querySelectorAll('.auto-toggle input').forEach(input=>{
 input.addEventListener('change',()=>{
  const label=input.closest('.auto-toggle').querySelector('.auto-toggle-label')
  if(label)label.textContent=input.checked?'فعال':'غیرفعال'
 })
})
