const embeddedFont = require('../controllers/embedded-font')
const mongoose   = require('mongoose')
const path       = require('path')
const puppeteer  = require('puppeteer-core')
const ejs        = require('ejs')
const Client    = require('../models/client.model')
const Project   = require('../models/project.model')
const Invoice   = require('../models/invoice.model')
const actions = require('../admin-actions')
const { requireAdminAuth } = require('../middlewares/auth')
const { normalizeDate, toEnglishDigits } = require('../controllers/normalize')
const app = require('express').Router()

const chromeCandidates = process.platform==='win32'
  ? ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe']
  : process.platform==='darwin' ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
  : ['/usr/bin/chromium','/usr/bin/chromium-browser','/usr/bin/google-chrome']
const CHROME_PATH = process.env.CHROME_PATH || chromeCandidates.find(file=>require('node:fs').existsSync(file)) || chromeCandidates[0]

function invoiceTheme(req) {
  return /(?:^|;\s*)sol-pdf-theme=dark(?:;|$)/.test(req.headers.cookie || '') ? 'dark' : 'light'
}

async function launchBrowser() {
  return await puppeteer.launch({
    executablePath: CHROME_PATH,
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox'
    ]
  })
}
// ─────────────────────────────────────────
//  ADMIN — INVOICES
// ─────────────────────────────────────────
app.post('/sw-admin/invoices/:id/status', requireAdminAuth, async (req, res) => {
  try {
    const { id } = req.params
    const { status } = req.body
    const allowedStatuses = ['draft', 'sent', 'paid', 'overdue', 'cancelled']

    if (!allowedStatuses.includes(status)) {
      return res.status(400).json({ success: false, message: 'وضعیت فاکتور نامعتبر است' })
    }

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'شناسه فاکتور نامعتبر است' })
    }

    // انتقال‌های مجاز (سمت چپ = وضعیت فعلی)
    const flow = {
      draft: ['sent', 'cancelled'],
      sent: ['draft', 'paid', 'cancelled'],
      overdue: ['sent', 'paid', 'cancelled'],
      paid: ['sent'],
      cancelled: ['draft', 'sent']
    }

    const invoice = await Invoice.findById(id)
    if (!invoice) {
      return res.status(404).json({ success: false, message: 'فاکتور پیدا نشد' })
    }

    if (!(flow[invoice.status] || []).includes(status)) {
      return res.status(400).json({ success: false, message: 'نمی‌توانید فاکتور را به این وضعیت تغییر دهید' })
    }

    invoice.status = status
    if (status === 'paid') invoice.paidAt = new Date()
    await actions.save(req, invoice)

    res.json({ success: true, status: invoice.status })
  } catch (err) {
    console.error('Invoice status error:', err)
    res.status(500).json({ success: false, message: 'وضعیت فاکتور تغییر نکرد' })
  }
})

app.post('/sw-admin/invoices/:id/delete', requireAdminAuth, async (req, res) => {
  try {
    const invoice = await actions.remove(req, Invoice, req.params.id)
    if (!invoice) return res.status(404).send('Invoice not found')
    res.redirect('/sw-admin/invoices')
  } catch (err) {
    console.error('Invoice delete error:', err)
    res.status(500).render('500')
  }
})

app.get('/sw-admin/invoices/export/pdf', requireAdminAuth, async (req, res) => {
  let browser

  try {
    const projectFilter=req.query.project||''
    if(projectFilter&&!mongoose.isObjectIdOrHexString(projectFilter))return res.sendStatus(400)
    const invoices = await Invoice.find(projectFilter?{project:projectFilter}:{})
      .populate('client', 'name company email phone')
      .populate('project', 'title')
      .sort({ createdAt: -1 })
      .lean()

    const invoiceStats = {
      total: invoices.length,
      draft: invoices.filter(inv => inv.status === 'draft').length,
      sent: invoices.filter(inv => inv.status === 'sent').length,
      paid: invoices.filter(inv => inv.status === 'paid').length,
      overdue: invoices.filter(inv => inv.status === 'overdue').length,
      cancelled: invoices.filter(inv => inv.status === 'cancelled').length
    }

    const html = await ejs.renderFile(
      path.join(__dirname, '..', 'views', 'admin', 'invoices-pdf.ejs'),
      {
        title: 'گزارش فاکتورها', embeddedFont, pdfTheme: invoiceTheme(req),
        invoices,
        invoiceStats
      }
    )

    browser = await launchBrowser()

    const page = await browser.newPage()

    await page.setContent(html, {
      waitUntil: 'networkidle0'
    })

    const pdfBuffer = await page.pdf({
      format: 'A4',
      printBackground: true,
      margin: {
        top: '14mm',
        right: '10mm',
        bottom: '14mm',
        left: '10mm'
      }
    })

    await browser.close()
    browser = null

    const fileName = `invoices-${Date.now()}.pdf`

    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`)
    res.setHeader('Content-Length', pdfBuffer.length)
    res.setHeader('Cache-Control', 'no-store')
    res.send(pdfBuffer)

  } catch (err) {
    if (browser) {
      await browser.close().catch(() => {})
    }

    console.error('Invoices PDF export error:', err)
    res.status(500).render('500')
  }
})

app.get('/sw-admin/invoices/:id/pdf', requireAdminAuth, async (req, res) => {
  let browser

  try {
    const { id } = req.params

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).send('شناسه فاکتور نامعتبر است')
    }

    const invoice = await Invoice.findById(id)
      .populate('client')
      .populate('project')
      .lean()

    if (!invoice) {
      return res.status(404).send('فاکتور پیدا نشد')
    }

    const escapeHtml = (value) => {
      return String(value ?? '—')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;')
    }

    const formatMoney = (value) => {
      const num = Number(value) || 0
      return num.toLocaleString('fa-IR')
    }

    const formatDate = (date) => {
      if (!date) return '—'

      const parsedDate = new Date(date)
      if (Number.isNaN(parsedDate.getTime())) return '—'

      return parsedDate.toLocaleDateString('fa-IR', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      })
    }

    const getClientName = (client) => {
      if (!client) return 'بدون مشتری'
      return escapeHtml(client.company || client.name || 'بدون نام')
    }

    const getProjectTitle = (project) => {
      if (!project) return 'بدون پروژه'
      return escapeHtml(project.title || 'بدون عنوان')
    }

    const getStatusLabel = (status) => {
      const map = {
        draft: 'پیش‌نویس',
        sent: 'ارسال‌شده',
        paid: 'پرداخت‌شده',
        overdue: 'معوق',
        cancelled: 'لغوشده'
      }

      return map[status] || 'نامشخص'
    }

    const buildItemsRows = (items) => {
      if (!Array.isArray(items) || !items.length) {
        return `
          <tr>
            <td>خدمات انجام‌شده</td>
            <td>۱</td>
            <td>${formatMoney(invoice.total)} تومان</td>
          </tr>
        `
      }

      return items.map(item => {
        const qty = Number(item.quantity) || 1
        const lineTotal = Number(item.total) || (qty * (Number(item.unitPrice) || 0))

        return `
          <tr>
            <td>${escapeHtml(item.description || '—')}</td>
            <td>${qty.toLocaleString('fa-IR')}</td>
            <td>${formatMoney(lineTotal)} تومان</td>
          </tr>
        `
      }).join('')
    }

    const html = `
      <!DOCTYPE html>
      <html lang="fa" dir="rtl" data-bs-theme="${invoiceTheme(req)}">
      <head>
        <meta charset="UTF-8" />
        <style>
          ${embeddedFont}
          * {
            box-sizing: border-box;
          }

          body {
            margin: 0;
            padding: 20px;
            overflow-wrap: anywhere;
            direction: rtl;
            font-family: var(--font-primary);
            color: var(--color-text-primary);
            background:var(--color-bg);
          }

          .invoice-box {
            width: 100%;
            border: 1px solid var(--color-border);
            border-radius: 18px;
            padding: 20px;
          }

          .header {
            display: flex;
            justify-content: space-between;
            align-items: flex-start;
            border-bottom: 2px solid var(--color-border);
            padding-bottom: 20px;
            margin-bottom: 24px;
          }

          .brand h1 {
            margin: 0 0 8px;
            font-size: var(--type-brand);
            color: var(--accent);
          }

          .brand p {
            margin: 0;
            color: var(--color-text-muted);
            font-size: var(--type-label);
          }

          .invoice-meta {
            text-align: left;
            direction: rtl;
            font-size: var(--type-label);
            line-height:var(--leading-body);
          }

          .section {
            margin-bottom: 22px;
          }

          .section-title {
            font-size: var(--type-body);
            font-weight: 700;
            margin-bottom: 10px;
            color: var(--color-text-primary);
          }

          .grid {
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: 12px;
          }

          .card {
            border: 1px solid var(--color-border);
            border-radius: 14px;
            padding: 14px;
            background: var(--color-surface);
          }

          .row {
            display: flex;
            justify-content: space-between;
            gap: 16px;
            padding: 8px 0;
            border-bottom: 1px dashed var(--color-border);
            font-size: var(--type-label);
          }

          .row:last-child {
            border-bottom: 0;
          }

          .label {
            color: var(--color-text-muted);
          }

          .value {
            font-weight: 700;
            color: var(--color-text-primary);
          }

          table {
            width: 100%;
            border-collapse: collapse;
            margin-top: 10px;
          }

          th {
            background: var(--tint);
            color: var(--accent);
            padding: 12px;
            font-size: var(--type-label);
            text-align: right;
            border: 1px solid var(--color-border);
          }

          td {
            padding: 12px;
            font-size: var(--type-label);
            border: 1px solid var(--color-border);
          }

          .total-box {
            margin-top: 24px;
            margin-right: auto;
            width: 320px;
            max-width: 100%;
            border: 1px solid var(--color-border);
            border-radius: 14px;
            overflow: hidden;
          }

          .total-row {
            display: flex;
            justify-content: space-between;
            padding: 14px 16px;
            background: var(--tint);
            font-size: var(--type-body);
            font-weight: 700;
            color: var(--accent);
          }

          .footer {
            margin-top: 36px;
            padding-top: 18px;
            border-top: 1px solid var(--color-border);
            color: var(--color-text-muted);
            font-size: var(--type-label);
            text-align: center;
          }
        </style>
      </head>

      <body>
        <div class="invoice-box">
          <div class="header">
            <div class="brand">
              <h1>فاکتور</h1>
              <p>سیستم مدیریت SoulWeb</p>
            </div>

            <div class="invoice-meta">
              <div><strong>شماره فاکتور:</strong> ${escapeHtml(invoice.invoiceNumber || '—')}</div>
              <div><strong>تاریخ صدور:</strong> ${formatDate(invoice.issueDate || invoice.createdAt)}</div>
              <div><strong>سررسید:</strong> ${formatDate(invoice.dueDate)}</div>
              <div><strong>وضعیت:</strong> ${getStatusLabel(invoice.status)}</div>
            </div>
          </div>

          <div class="section">
            <div class="section-title">اطلاعات فاکتور</div>

            <div class="grid">
              <div class="card">
                <div class="row">
                  <span class="label">مشتری</span>
                  <span class="value">${getClientName(invoice.client)}</span>
                </div>

                <div class="row">
                  <span class="label">پروژه</span>
                  <span class="value">${getProjectTitle(invoice.project)}</span>
                </div>
              </div>

              <div class="card">
                <div class="row">
                  <span class="label">شماره</span>
                  <span class="value">${escapeHtml(invoice.invoiceNumber || '—')}</span>
                </div>

                <div class="row">
                  <span class="label">مبلغ کل</span>
                  <span class="value">${formatMoney(invoice.total)} تومان</span>
                </div>
              </div>
            </div>
          </div>

          <div class="section">
            <div class="section-title">جزئیات</div>

            <table>
              <thead>
                <tr>
                  <th>شرح</th>
                  <th>تعداد</th>
                  <th>مبلغ</th>
                </tr>
              </thead>

              <tbody>
                ${buildItemsRows(invoice.items)}
              </tbody>
            </table>
          </div>

          <div class="total-box">
            <div class="total-row">
              <span>جمع کل</span>
              <span>${formatMoney(invoice.total)} تومان</span>
            </div>
          </div>

          <div class="footer">
            این فاکتور به‌صورت خودکار صادر شده است.
          </div>
        </div>
      </body>
      </html>
    `

    browser = await launchBrowser()

    const page = await browser.newPage()

    await page.setContent(html, {
      waitUntil: 'networkidle0'
    })

    const pdfBuffer = await page.pdf({
      format: 'A4',
      printBackground: true,
      margin: {
        top: '14mm',
        right: '14mm',
        bottom: '14mm',
        left: '14mm'
      }
    })

    await browser.close()
    browser = null

    const fileName = `invoice-${invoice.invoiceNumber || invoice._id}.pdf`

    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`)
    res.setHeader('Content-Length', pdfBuffer.length)

    return res.send(pdfBuffer)
  } catch (err) {
    if (browser) {
      await browser.close().catch(() => {})
    }

    console.error('Invoice PDF Error:', err)
    return res.status(500).render('500')
  }
})

app.get('/sw-admin/invoices', requireAdminAuth, async (req, res) => {
  try {
    const projectFilter = req.query.project || ''
    if(projectFilter && !mongoose.isObjectIdOrHexString(projectFilter))return res.sendStatus(400)
    const contextProject = projectFilter ? await Project.findById(projectFilter).select('title client').lean() : null
    if(projectFilter && !contextProject)return res.sendStatus(404)
    const invoices = await Invoice.find(projectFilter?{project:projectFilter}:{})
      .populate('client', 'name company email phone')
      .populate('project', 'title')
      .sort({ createdAt: -1 })
      .lean()

    const clients = await Client.find({ isActive: true })
      .select('name company email')
      .sort({ createdAt: -1 })
      .lean()

    const sumInvoicesByStatus = (status) => {
      return invoices
        .filter(inv => inv.status === status)
        .reduce((sum, inv) => sum + (Number(inv.total) || 0), 0)
    }

    const invoiceStats = {
      total: invoices.length,

      draft: invoices.filter(inv => inv.status === 'draft').length,
      sent: invoices.filter(inv => inv.status === 'sent').length,
      paid: invoices.filter(inv => inv.status === 'paid').length,
      overdue: invoices.filter(inv => inv.status === 'overdue').length,
      cancelled: invoices.filter(inv => inv.status === 'cancelled').length,

      paidAmount: sumInvoicesByStatus('paid'),
      sentAmount: sumInvoicesByStatus('sent'),
      overdueAmount: sumInvoicesByStatus('overdue')
    }

    res.render('admin/Invoices', {
      layout: 'layouts/sw-admin',
      title: 'مدیریت فاکتورها',
      invoices,
      clients,
      invoiceStats, projectFilter, contextProject
    })
  } catch (err) {
    console.error('Invoices page error:', err)
    res.status(500).render('500')
  }
})

app.get('/sw-admin/clients/:clientId/projects' , requireAdminAuth , async (req, res) => {
  try {
    const { clientId } = req.params

    if (!mongoose.Types.ObjectId.isValid(clientId)) {
      return res.status(400).json({
        message: 'شناسه مشتری معتبر نیست'
      })
    }

    const projects = await Project.find({ client: clientId })
      .select(res.locals.access('clients') ? 'title status progress deadline' : 'title')
      .sort({ createdAt: -1 })
      .lean()

    res.json(projects)

  } catch (err) {
    console.error('Client projects fetch error:', err)
    res.status(500).json({
      message: 'پروژه‌های مشتری بارگذاری نشدند'
    })
  }
})

app.post('/sw-admin/invoices/add' , requireAdminAuth , async (req, res) => {
  try {
    const {
      client,
      project,
      item_desc,
      item_qty,
      item_price,
      issue_date,
      due_date,
      note,
      status
    } = req.body

    if (!client) {
      return res.status(400).send('مشتری را انتخاب کنید')
    }

    if (!mongoose.Types.ObjectId.isValid(client)) {
      return res.status(400).send('شناسه مشتری معتبر نیست')
    }

    if (project && !mongoose.Types.ObjectId.isValid(project)) {
      return res.status(400).send('شناسه پروژه معتبر نیست')
    }

    const foundClient = await Client.findById(client).lean()

    if (!foundClient) {
      return res.status(404).send('مشتری پیدا نشد')
    }

    let foundProject = null

    if (project) {
      foundProject = await Project.findOne({
        _id: project,
        client
      }).lean()

      if (!foundProject) {
        return res.status(400).send('پروژه‌ای از همین مشتری انتخاب کنید')
      }
    }

    const normalizeArray = (value) => {
      if (Array.isArray(value)) return value
      if (value === undefined || value === null) return []
      return [value]
    }

    const descriptions = normalizeArray(item_desc)
    const quantities = normalizeArray(item_qty)
    const prices = normalizeArray(item_price)

    const items = descriptions.map((desc, index) => ({
      description: typeof desc === 'string' ? desc.trim() : '',
      quantity: Number(toEnglishDigits(quantities[index])),
      unitPrice: Number(String(toEnglishDigits(prices[index])).replace(/[,،٬]/g, ''))
    }))
    if (!items.length || items.some(item => !item.description ||
        !Number.isSafeInteger(item.quantity) || item.quantity < 1 ||
        !Number.isSafeInteger(item.unitPrice) || item.unitPrice < 1)) {
      return res.status(400).send('شرح، تعداد و مبلغ هر ردیف را بررسی کنید')
    }

    const generateInvoiceNumber = async () => {
      const count = await Invoice.countDocuments()
      const nextNumber = count + 1001
      return `INV-${nextNumber}`
    }

    let invoiceNumber = await generateInvoiceNumber()

    let exists = await Invoice.exists({ invoiceNumber })

    while (exists) {
      invoiceNumber = `INV-${Date.now()}`
      exists = await Invoice.exists({ invoiceNumber })
    }

const parsedIssueDate = normalizeDate(issue_date)
const parsedDueDate   = normalizeDate(due_date)

if (issue_date && !parsedIssueDate) {
  return res.status(400).send('تاریخ صدور را بررسی کنید')
}
if (due_date && !parsedDueDate) {
  return res.status(400).send('تاریخ سررسید را بررسی کنید')
}

await actions.create(req, Invoice, {
  invoiceNumber,
  client,
  project: project || null,
  items,
  issueDate: parsedIssueDate || new Date(),
  dueDate: parsedDueDate,
  notes: note ? String(note).trim() : '',
  status: ['draft', 'sent'].includes(status) ? status : 'sent',
  currency: 'IRR',
  createdBy: req.session.user.id
})

    res.redirect('/sw-admin/invoices')

  } catch (err) {
    console.error('Invoice create error:', err)
    res.status(500).render('500')
  }
})

// Linking an existing invoice only changes the relationship, never its monetary fields or payment status.
app.post('/sw-admin/invoices/:id/project',requireAdminAuth,async(req,res)=>{
  if(!mongoose.isObjectIdOrHexString(req.params.id))return res.sendStatus(404)
  const invoice=await Invoice.findById(req.params.id).select('client project').lean()
  if(!invoice)return res.sendStatus(404)
  const project=req.body?.project
  if(typeof project!=='string'||(project&&(!mongoose.isObjectIdOrHexString(project)||!await Project.exists({_id:project,client:invoice.client}))))return res.status(400).send('پروژه ای از همین مشتری انتخاب کنید.')
  const updated=await actions.change(req,Invoice,invoice._id,{project:project||null})
  if(!updated)return res.sendStatus(404)
  res.redirect(303,'/sw-admin/invoices/'+invoice._id+'/edit')
})
module.exports = app
