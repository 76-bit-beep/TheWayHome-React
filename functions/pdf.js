import {PDFDocument,StandardFonts,rgb,PageSizes} from 'pdf-lib'
import {longDate,money} from './format.js'
import {paymentHistory} from './paymentHistory.js'

const ink = rgb(.12,.23,.23), moss = rgb(.26,.36,.29), clay = rgb(.60,.31,.19)
export async function renderPdf(data) {
  const {business:b,customer:c,agreement:a,reference,issued,deadline} = data
  const pdf = await PDFDocument.create()
  pdf.setTitle(reference+' • '+b.name)
  const regular = await pdf.embedFont(StandardFonts.Helvetica)
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold)
  const title = await pdf.embedFont(StandardFonts.TimesRomanBold)
  const supported = new Set(regular.getCharacterSet())
  let page,y
  function draw(value,x,at,size=10,font=regular,color=ink) {
    page.drawText(value,{x,y:at,size,font,color})
  }
  function next() {
    page = pdf.addPage(PageSizes.A4)
    page.drawRectangle({x:0,y:767,width:596,height:75,color:moss})
    const invoice = data.production && data.stage==='paid' && data.agreedTotalCents>0
    draw(invoice ? 'Final invoice' : data.stage==='paid'?'Paid statement':'Deposit confirmation',42,797,23,title,rgb(1,.97,.90))
    draw(reference,365,809,11,bold,rgb(1,.97,.90))
    draw('Issued '+longDate(issued)+'   /   v'+data.version,365,788,10,regular,rgb(1,.97,.90))
    if(data.ownerReview) draw('OWNER REVIEW  /  TEST ONLY  /  NO PAYMENT DUE',42,48,10,bold,clay)
    draw(invoice ? 'Paid in full' : 'Payment record   /   Not a tax invoice',42,32,9,regular,moss)
    draw('Page '+pdf.getPageCount(),505,32,9,bold,moss)
    y=739
  }
  function room(height) { if(y-height<50) next() }
  function line(text,amount=null,font=regular,size=10,color=ink) {
    let row=''
    const limit=amount===null ? 508 : 385
    function flush(last) {
      room(size+8)
      draw(row,42,y,size,font,color)
      if(last && amount!==null) {
        const value=money(amount)
        draw(value,551-font.widthOfTextAtSize(value,size),y,size,font,color)
      }
      y-=size+8
      row=''
    }
    for(const ch of String(text).replace(/\s+/g,' ')) {
      const safe=supported.has(ch.codePointAt(0)) ? ch : '?'
      if(font.widthOfTextAtSize(row+safe,size)>limit) flush(false)
      row+=safe
    }
    flush(true)
  }
  function heading(label) {
    room(72)
    y-=21
    page.drawLine({start:{x:42,y:y+14},end:{x:551,y:y+14},thickness:.6,color:clay})
    line(label,null,bold,10,clay)
  }
  next()
  line(b.name,null,title,19,moss)
  line(b.address)
  line([b.email,b.phone,b.mobile].join('   /   '))
  if(a?.enabled && data.registration) line('VAT registration '+data.registration)
  heading('BILLED TO')
  line([c.name,c.email].filter(Boolean).join('   /   '),null,bold)
  line(c.address || 'Billing address not supplied')
  if(c.vat) line('Customer VAT number '+c.vat)
  heading('THE COTTAGE')
  const nights=(Date.parse(data.checkOut)-Date.parse(data.checkIn))/86400000
  line(longDate(data.checkIn)+' to '+longDate(data.checkOut)+'    /    '+nights+' nights    /    '+data.guests+' guests')
  if(a?.enabled) {
    line('Accommodation excluding VAT',a.netCents)
    line('VAT '+a.bps/100+'% ('+a.method+' pricing)',a.vatCents)
  }
  line('Total accommodation cost',data.agreedTotalCents,bold,12)
  if(data.requiredDepositCents!=null) line('Required deposit',data.requiredDepositCents)
  heading('PAYMENT HISTORY')
  for(const entry of paymentHistory(data)) {
    if(y<95) { next(); heading('PAYMENT HISTORY CONTINUED') }
    line([longDate(entry.day),entry.label,entry.method,entry.reference].filter(Boolean).join('   /   '),
      entry.amountCents,regular,10,entry.amountCents<0 ? clay : ink)
  }
  room(130)
  heading('ACCOUNT SUMMARY')
  line('Total received',data.totalPaidCents+data.totalRefundedCents)
  if(data.totalRefundedCents) line('Refunds',-data.totalRefundedCents)
  line('Outstanding balance',data.outstandingCents,bold,13,moss)
  if(data.outstandingCents) {
    line('Balance due '+longDate(deadline)+'    /    Payment reference '+reference,null,bold)
    if(b.bank) {
      heading('BANKING DETAILS')
      line(b.bank+'   /   '+b.holder)
      line(b.accountType+'   /   '+b.number+'   /   Branch '+b.branch)
    }
  }
  room(62)
  y-=14
  line('Thank you for choosing '+b.name+'.',null,title,14,moss)
  line(b.website)
  return pdf.save()
}
