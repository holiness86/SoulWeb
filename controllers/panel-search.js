const { taskScope } = require('./task-access')
const Client = require('../models/client.model')
const Project = require('../models/project.model')
const Task = require('../models/task.model')
const Ticket = require('../models/Ticket.model')
const Invoice = require('../models/invoice.model')
const BlogPost = require('../models/blogPost.model')
const Portfolio = require('../models/portfolio.model')
const Prospect = require('../models/prospect.model')

function literalPattern(input) {
  const normalized = input.trim().replace(/[۰-۹]/g,c=>String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c))).replace(/[٠-٩]/g,c=>String('٠١٢٣٤٥٦٧٨٩'.indexOf(c)))
  return new RegExp([...normalized].map(c=>{
    if (c==='ی'||c==='ي') return '[یي]'
    if (c==='ک'||c==='ك') return '[کك]'
    if (/\d/.test(c)) return '['+c+'۰۱۲۳۴۵۶۷۸۹'[+c]+'٠١٢٣٤٥٦٧٨٩'[+c]+']'
    if (/\s|‌/.test(c)) return '[\\s‌]+'
    return c.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')
  }).join(''),'i')
}
const titleOf = value => String(value || 'بدون عنوان').slice(0,140)
const listHref = (page,title) => '/sw-admin/'+page+'?find='+encodeURIComponent(title)
const hashHref = (page,row) => '/sw-admin/'+page+'#'+String(row._id)
async function panelSearch(req,res) {
  const q=typeof req.query.q==='string'?req.query.q.trim().slice(0,80):''
  if(q.length<2) return res.json({items:[]})
  const pattern=literalPattern(q)
  const scope=res.locals.manageAccounts?{}:{assignedTo:req.session.user.id}
  const defs=[
    {page:'projects',type:'پروژه',icon:'bi-kanban',Model:Project,fields:['title','techStack'],label:r=>r.title,href:r=>'/sw-admin/projects?search='+encodeURIComponent(r.title)},
    {page:'clients',type:'مشتری',icon:'bi-people',Model:Client,fields:['name','company','email','phone'],select:'name company',label:r=>r.name,href:r=>'/sw-admin/clients?q='+encodeURIComponent(r.name)},
    {page:'tasks',type:'وظیفه',icon:'bi-list-check',Model:Task,fields:['title'],scope:taskScope(req,res),label:r=>r.title,href:r=>hashHref('tasks',r)},
    {page:'tickets',type:'تیکت',icon:'bi-ticket-detailed',Model:Ticket,fields:['subject','ticketNo','requesterName'],scope,label:r=>r.subject,href:r=>hashHref('tickets',r)},
    {page:'invoices',type:'فاکتور',icon:'bi-receipt',Model:Invoice,fields:['invoiceNumber'],label:r=>r.invoiceNumber,href:r=>hashHref('invoices',r)},
    {page:'blog',type:'مقاله',icon:'bi-journal-text',Model:BlogPost,fields:['title','slug'],label:r=>r.title,href:r=>listHref('blog',r.title)},
    {page:'portfolio',type:'نمونه کار',icon:'bi-collection',Model:Portfolio,fields:['title','slug'],label:r=>r.title,href:r=>listHref('portfolio',r.title)},
    {page:'prospects',type:'مشتری بالقوه',icon:'bi-person-plus',Model:Prospect,fields:['firstName','lastName','company','phone'],select:'firstName lastName',label:r=>[r.firstName,r.lastName].filter(Boolean).join(' '),href:r=>'/sw-admin/prospects/'+r._id}
  ].filter(def=>res.locals.access(def.page))
  const groups=await Promise.allSettled(defs.map(async def=>{
    const query={...(def.scope||{}),$or:def.fields.map(field=>({[field]:pattern}))}
    if (def.page==='prospects') query.$or.push({$expr:{$regexMatch:{input:{$concat:[{$ifNull:['$firstName','']},' ',{$ifNull:['$lastName','']}]},regex:pattern}}})
    const rows=await def.Model.find(query).select(def.select||def.fields[0]).limit(4).maxTimeMS(1200).lean()
    return rows.map(row=>({label:titleOf(def.label(row)),group:def.type,icon:def.icon,href:def.href(row)}))
  }))
  const items=groups.flatMap(group=>group.status==='fulfilled'?group.value:[])
  return res.json({items,partial:groups.some(group=>group.status==='rejected')})
}
module.exports={panelSearch,literalPattern}
