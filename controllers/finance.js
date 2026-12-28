const moment=require('jalali-moment')
const {dateKey,validDateKey}=require('./crm')
function period(value, now=new Date()) {
  const today=moment(dateKey(now),'YYYY-MM-DD',true).locale('en')
  const key=typeof value==='string'&&/^\d{4}\/\d{2}$/.test(value)?value:today.format('jYYYY/jMM')
  const start=moment(key+'/01','jYYYY/jMM/jDD',true).locale('en')
  if(!start.isValid()||start.format('jYYYY/jMM')!==key) return null
  const at = m=> new Date(m.format('YYYY-MM-DD')+'T00:00:00+03:30')
  return {key,start:at(start),end:at(start.clone().add(1,'jMonth'))}
}
function expenseFields(body) {
  const title=typeof body.title==='string'?body.title.trim():''
  const category=body.category
  const amount=typeof body.amount==='string'&&/^\d+$/.test(body.amount)?Number(body.amount):NaN
  const date=body.date
  const notes=typeof body.notes==='string'?body.notes.trim():''
  if(!title||title.length>140||!['hosting','payroll','marketing','tools','office','other'].includes(category)||!Number.isSafeInteger(amount)||amount<1||amount>1e14||!validDateKey(date)||notes.length>1000)return null
  return {title,category,amount,occurredAt:new Date(date+'T12:00:00+03:30'),notes}
}
module.exports={period,expenseFields}
