const moment=require('jalali-moment')
const {validDateKey}=require('./crm')
function renewalAnchor(date) {
 if(!validDateKey(date))return null
 return moment(date,'YYYY-MM-DD',true).locale('en').jDate()
}
function nextRenewal(date,period,anchor) {
 if(!validDateKey(date)||!['monthly','yearly'].includes(period)||!Number.isInteger(anchor)||anchor<1||anchor>31)return null
 const current=moment(date,'YYYY-MM-DD',true).locale('en')
 const next=current.startOf('jMonth').add(period==='monthly'?1:12,'jMonth')
 const max=next.clone().endOf('jMonth').jDate()
 return next.jDate(Math.min(anchor,max)).format('YYYY-MM-DD')
}
module.exports={renewalAnchor,nextRenewal}
