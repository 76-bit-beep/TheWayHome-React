import {PDFDocument,StandardFonts,rgb,PageSizes} from 'pdf-lib'
import {longDate,money} from './format.js'
import {paymentHistory} from './paymentHistory.js'

const olive=rgb(.20,.26,.17), sage=rgb(.34,.40,.28), ink=rgb(.17,.18,.15)
const cream=rgb(1,.994,.975), sand=rgb(.946,.925,.864), gold=rgb(.83,.74,.54)
const rust=rgb(.54,.25,.14), white=rgb(1,1,1)
const [width,height]=PageSizes.A4
const left=38,right=width-left,span=right-left

export function documentStatus(data) {
  if(data.cancelled)return 'CANCELLED'
  if(data.agreedTotalCents===0)return 'COMPLIMENTARY'
  if(data.paymentStatus==='paid' && data.outstandingCents===0 &&
    data.totalPaidCents===data.agreedTotalCents && data.agreedTotalCents>0)return 'PAID IN FULL'
  if(data.totalRefundedCents && !data.totalPaidCents)return 'FULLY REFUNDED'
  return data.totalPaidCents ? 'PART PAID' : 'UNPAID'
}

export async function renderPdf(data) {
  const {business:b,customer:c,guest=c,agreement:a,reference,issued,deadline,
    agreedTotalCents:total,totalPaidCents:net,outstandingCents:due}=data
  const {refund}=data
  const status=refund ? (data.cancelled?'CANCELLED  /  ':'')+(net?'PARTIALLY REFUNDED':'FULLY REFUNDED') : documentStatus(data)
  const title=refund ? (refund.invoice?'Credit note':'Refund confirmation')
    :data.stage==='deposit'?'Deposit confirmation'
    :data.stage==='paid' && status==='PAID IN FULL'?'Final paid invoice'
    :data.stage==='adjustment'?'Booking adjustment'
    :data.event==='refund'?'Refund statement'
    :data.stage==='correction'?'Payment correction':'Payment statement'
  const pdf=await PDFDocument.create()
  pdf.setTitle((refund?.reference ?? reference)+' - '+title+' - '+b.name)
  const [regular,bold,serif,italic]=await Promise.all([
    StandardFonts.Helvetica,StandardFonts.HelveticaBold,StandardFonts.TimesRoman,StandardFonts.TimesRomanItalic
  ].map(font=>pdf.embedFont(font)))
  const supported=new Set(regular.getCharacterSet())
  const clean=value=>Array.from(String(value).replace(/\s+/g,' '),ch=>supported.has(ch.codePointAt(0))?ch:'?').join('')
  let page,y
  function text(value,x,at,size=11,font=regular,color=ink,align='left',limit=span) {
    const line=clean(value)
    const w=font.widthOfTextAtSize(line,size)
    if(w>limit)size*=limit/w
    const offset=Math.min(w,limit)*(align==='right'?1:align==='center' ? 0.5 : 0)
    page.drawText(line,{x:x-offset,y:at,size,font,color})
  }
  function box(x,top,w,h,color) {page.drawRectangle({x,y:top-h,width:w,height:h,color})}
  function wrap(value,limit,size=11,font=regular) {
    const lines=[]
    let line=''
    for(const ch of clean(value)) {
      if(font.widthOfTextAtSize(line+ch,size)>limit) {
        const pos=line.lastIndexOf(' ')
        const split=pos>line.length/2?pos:line.length
        lines.push(line.slice(0,split))
        line=line.slice(split).trimStart()
      }
      line+=ch
    }
    return [...lines,line]
  }
  const footer=[
    b.name+'   \u00b7   '+b.address,
    'Landline: '+b.phone+'     /     Mobile / WhatsApp: '+b.mobile,
    b.email+'     /     '+b.website
  ].flatMap(s=>wrap(s,span,9.5))
  const floor=70+footer.length*12
  function next() {
    page=pdf.addPage(PageSizes.A4)
    box(0,height,width,height,cream)
    box(0,height,width,88,olive)
    box(0,height-88,width,2,gold)
    text(b.name,left,794,27,serif,white,'left',245)
    text('Self-Catering \u00b7 Vredenburg',left,773,12,italic,sand)
    text(title,right,800,21,serif,white,'right',258)
    text(refund?.reference ?? reference+'   /   v'+data.version,right,778,11,bold,sand,'right',258)
    text('Issued '+longDate(issued),left,728,10.5,regular,sage)
    text(status,right,728,12,bold,olive,'right')
    box(left,716,span,1,gold)
    box(left,floor-10,span,.8,gold)
    text('Thank you for choosing our home away from home.',width/2,floor-31,14,italic,olive,'center')
    footer.forEach((s,i)=>text(s,width/2,floor-48-i*12,9.5,regular,sage,'center'))
    text(data.sample?'FICTIONAL SAMPLE  /  NOT FOR PAYMENT':data.ownerReview?'OWNER REVIEW  /  TEST ONLY':
      'Payment record  /  Not a tax invoice',left,18,8,bold,sage)
    text('Page '+pdf.getPageCount(),right,18,9,regular,sage,'right')
    y=688
  }
  function room(h) {if(y-h<floor)next()}
  function heading(label,space=50) {
    room(space)
    text(label,left,y,17,serif,olive)
    y-=20
  }
  function detail(value) {
    for(const line of wrap(value,span)) {
      room(15)
      text(line,left,y)
      y-=15
    }
  }
  next()
  heading('Your Stay')
  const nights=(Date.parse(data.checkOut)-Date.parse(data.checkIn))/86400000
  const stay=['The Cottage',data.guests && data.guests+' guest'+(data.guests===1?'':'s'),nights && nights+' night'+(nights===1?'':'s')]
  text(stay.filter(Boolean).join('    /    '),left,y,11,bold)
  text('Booking '+(data.bookingId || reference),right,y,10,regular,sage,'right',265)
  y-=23
  text('Check-in   '+longDate(data.checkIn),left,y)
  text('Check-out   '+longDate(data.checkOut),left+270,y)
  y-=23
  detail([guest.name,guest.phone,guest.email].filter(Boolean).join('   /   '))
  if(c.name!==guest.name || c.email!==guest.email || c.address || c.vat) {
    detail('Billed to: '+[c.name,c.email,c.address,c.vat && 'VAT '+c.vat].filter(Boolean).join('  /  '))
  }
  if(a?.enabled && data.registration)detail('VAT registration: '+data.registration)
  if(!a)detail('Historical VAT treatment unknown.')
  if(refund) {
    if(refund.invoice)detail('Original invoice: '+refund.invoice)
    detail('Refund date: '+longDate(refund.date)+'    /    Method: '+refund.method)
    detail('Reason: '+refund.reason)
  }
  y-=24
  const charges=[],payments=[]
  const quoted=data.quotedTotalCents ?? total
  charges.push(['Accommodation',quoted])
  if(quoted!==total)charges.push([quoted>total?'Agreed discount':'Price adjustment',total-quoted])
  charges.push(['Agreed price',total])
  if(a?.enabled)charges.push(['Excluding VAT',a.netCents],['VAT '+a.bps/100+'% ('+a.method+')',a.vatCents])
  if(data.previousTotalCents!=null && data.previousTotalCents!==total)charges.push(['Previously agreed',data.previousTotalCents])
  const entries=paymentHistory(data)
  let deposit=0,additional=0,reversals=0
  for(const entry of entries) {
    if(entry.amountCents>0) {
      const part=Math.max(0,entry.depositChange || 0)
      deposit+=part
      additional+=entry.amountCents-part
    } else if(entry.type!=='refund')reversals+=entry.amountCents
  }
  if(data.previousDepositCents!=null && data.previousDepositCents!==data.requiredDepositCents)
    payments.push(['Previous requirement',data.previousDepositCents])
  if(data.requiredDepositCents!=null)payments.push(['Deposit required',data.requiredDepositCents])
  payments.push(['Deposit received',deposit],['Additional payments',additional])
  if(data.totalRefundedCents)payments.push(['Refunds',-data.totalRefundedCents])
  if(reversals)payments.push(['Reversals',reversals])
  if(refund) {
    payments.length=0
    payments.push(['Original payments',net+data.totalRefundedCents],['Previous refunds',-refund.previousCents],
      ['Current refund',-refund.amountCents],['Total refunded',data.totalRefundedCents])
    if(a?.enabled) {
      // Round the cumulative gross credit so split refunds retain the original VAT rounding.
      const vat=gross=>Math.round(gross*a.bps/(10000+a.bps))
      const credit=vat(data.totalRefundedCents)-vat(refund.previousCents)
      payments.push(['Refund excluding VAT',refund.amountCents-credit],['VAT in refund',credit])
    }
  }
  const rows=Math.max(charges.length,payments.length)
  room(128+rows*21)
  text('Accommodation charges',left,y,16,serif,olive)
  text('Payments',left+270,y,16,serif,olive)
  y-=25
  function amount(label,cents,x,at,strong=false) {
    const font=strong?bold:regular
    text(label,x,at,10.5,font,ink,'left',145)
    text(money(cents),x+span-270,at,11,font,cents<0?rust:ink,'right',99)
  }
  for(const [items,x] of [[charges,left],[payments,left+270]]) {
    items.forEach(([label,cents],i)=>amount(label,cents,x,y-21*i))
  }
  y-=21*rows
  box(left,y+7,span,.65,gold)
  y-=10
  amount('Total accommodation cost',total,left,y,true)
  amount(refund?'Net amount retained':'Total net payments received',net,left+270,y,true)
  y-=12
  box(left,y,span,36,sand)
  text(refund?'Amount refunded':data.cancelled?'Cancelled stay - ledger balance':'Outstanding balance',left+12,y-23,13,bold,olive)
  text(money(refund?refund.amountCents:due),right-12,y-24,17,bold,olive,'right')
  y-=52
  if(!refund && due>0 && deadline && !data.cancelled)detail('Balance due '+longDate(deadline)+'    /    Payment reference '+reference)
  y-=20
  function table(continued=false) {
    heading('Payment history'+(continued?' (continued)':''),68)
    box(left,y+10,span,19,sand)
    for(const [label,x] of [['DATE',left+6],['TRANSACTION',left+112],['METHOD',left+305],['AMOUNT',right-6]]) {
      text(label,x,y-3,9,bold,olive,label==='AMOUNT'?'right':'left')
    }
    y-=24
  }
  table()
  for(const entry of entries) {
    const description=wrap(entry.label+(entry.reversed?' (reversed)':''),185,10.5)
    if(entry.reference)description.push(...wrap(entry.reference,185,10.5))
    const method=wrap(entry.method || '-',102,10.5)
    const count=Math.max(description.length,method.length)
    if(y-count*14-14<floor){next();table(true)}
    text(longDate(entry.day)||'Unknown',left+6,y,10,regular,ink,'left',101)
    description.forEach((line,i)=>text(line,left+112,y-i*14,10.5,regular,i?sage:ink))
    method.forEach((line,i)=>text(line,left+305,y-i*14,10.5))
    text(money(entry.amountCents),right-6,y,10.5,bold,entry.amountCents<0?rust:ink,'right',96)
    y-=count*14+14
    box(left,y+16,span,.45,gold)
  }
  if(!entries.length)detail('No payments recorded.')
  if(!refund && due>0 && !data.cancelled && ((b.bank && b.number) || b.instructions?.trim())) {
    y-=10
    heading('Payment instructions',75)
    if(b.bank && b.number) {
      detail([b.bank,b.holder].filter(Boolean).join('   /   '))
      detail([b.accountType,'Account '+b.number,b.branch && 'Branch '+b.branch].filter(Boolean).join('   /   '))
    }
    if(b.instructions?.trim())detail(b.instructions)
  }
  return pdf.save()
}
