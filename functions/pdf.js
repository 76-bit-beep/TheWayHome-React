import {PDFDocument,StandardFonts,rgb,PageSizes} from 'pdf-lib'
import {longDate,money} from './format.js'
import {paymentHistory} from './paymentHistory.js'

const navy=rgb(8/255,47/255,109/255), mutedBlue=rgb(54/255,89/255,125/255)
const ink=rgb(20/255,43/255,70/255), white=rgb(1,1,1)
const softBlue=rgb(237/255,246/255,1), divider=rgb(131/255,189/255,232/255)
const accent=rgb(7/255,91/255,158/255)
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
    box(0,height,width,height,white)
    box(0,height,width,88,navy)
    box(0,height-88,width,2,divider)
    text(b.name,left,794,27,serif,white,'left',245)
    text('Self-Catering \u00b7 Vredenburg',left,773,12,italic,softBlue)
    text(title,right,800,21,serif,white,'right',258)
    text(refund?.reference ?? reference+'   /   v'+data.version,right,778,11,bold,softBlue,'right',258)
    text('Issued '+longDate(issued),left,728,10.5,regular,mutedBlue)
    text(status,right,728,12,bold,navy,'right')
    box(left,716,span,1,divider)
    box(left,floor-10,span,.8,divider)
    text('Thank you for choosing our home away from home.',width/2,floor-31,14,italic,navy,'center')
    footer.forEach((s,i)=>text(s,width/2,floor-48-i*12,9.5,regular,mutedBlue,'center'))
    text(data.sample?'FICTIONAL SAMPLE  /  NOT FOR PAYMENT':data.ownerReview?'OWNER REVIEW  /  TEST ONLY':
      'Payment record  /  Not a tax invoice',left,18,8,bold,mutedBlue)
    text('Page '+pdf.getPageCount(),right,18,9,regular,mutedBlue,'right')
    y=688
  }
  function room(h) {if(y-h<floor)next()}
  function heading(label,space=50) {
    room(space)
    text(label,left,y,17,serif,navy)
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
  text('Booking '+(data.bookingId || reference),right,y,10,regular,mutedBlue,'right',265)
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
  function amount(label,cents,strong=false) {
    room(21)
    const font=strong?bold:regular
    text(label,left+6,y,12,font,navy)
    text(money(cents),right-6,y,12,font,cents<0?accent:ink,'right')
    y-=21
  }
  room(a?.enabled?145:103)
  if(a?.enabled) {
    amount('Excluding VAT',a.netCents)
    amount('VAT '+a.bps/100+'% ('+a.method+')',a.vatCents)
  }
  amount('Total Accommodation Cost',total,true)
  y-=10
  const entries=paymentHistory(data)
  const labels={'Full payment':'Full Payment','Final payment':'Final Payment',
    'Deposit received':'Deposit','Additional payment':'Part Payment'}
  function table(continued=false) {
    heading('Payment history'+(continued?' (continued)':''),68)
    box(left,y+10,span,19,softBlue)
    for(const [label,x] of [['DATE',left+6],['TRANSACTION',left+112],['METHOD',left+305],['AMOUNT',right-6]]) {
      text(label,x,y-3,9,bold,navy,label==='AMOUNT'?'right':'left')
    }
    y-=24
  }
  table()
  for(const entry of entries) {
    const label=labels[entry.label] ?? entry.label
    const description=wrap(label+(entry.reversed?' (reversed)':''),185,10.5)
    if(entry.reference)description.push(...wrap(entry.reference,185,10.5))
    const method=wrap(entry.method || '-',102,10.5)
    const count=Math.max(description.length,method.length)
    if(y-count*14-14<floor){next();table(true)}
    text(longDate(entry.day)||'Unknown',left+6,y,10,regular,ink,'left',101)
    description.forEach((line,i)=>text(line,left+112,y-i*14,10.5,regular,i?mutedBlue:ink))
    method.forEach((line,i)=>text(line,left+305,y-i*14,10.5))
    text(money(entry.amountCents),right-6,y,10.5,bold,entry.amountCents<0?accent:ink,'right',96)
    y-=count*14+14
    box(left,y+16,span,.45,divider)
  }
  if(!entries.length)detail('No payments recorded.')
  room(refund?(a?.enabled?195:153):105)
  y-=8
  if(refund) {
    amount('Total Paid',net+data.totalRefundedCents,true)
    amount('Previous refunds',refund.previousCents)
    amount('Current refund',refund.amountCents)
    amount('Total refunded',data.totalRefundedCents,true)
    if(a?.enabled) {
      // Round the cumulative gross credit so split refunds retain the original VAT rounding.
      const vat=gross=>Math.round(gross*a.bps/(10000+a.bps))
      const credit=vat(data.totalRefundedCents)-vat(refund.previousCents)
      amount('Refund excluding VAT',refund.amountCents-credit)
      amount('VAT in refund',credit)
    }
  } else amount('Total Paid',net,true)
  box(left,y+6,span,36,softBlue)
  text(refund || data.cancelled?'Net Amount Retained':'Outstanding Balance',left+12,y-17,13,bold,navy)
  text(money(refund || data.cancelled?net:due),right-12,y-18,17,bold,navy,'right')
  y-=50
  if(!refund && due>0 && deadline && !data.cancelled)detail('Balance due '+longDate(deadline)+'    /    Payment reference '+reference)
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
