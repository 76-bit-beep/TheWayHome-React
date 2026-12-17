import {money,longDate} from './format.js'
import {requireValid} from './ledger.js'

export const sender = {address:'info@thewayhome.co.za',name:'The Way Home'}
export function mailbox(value) {
  if(typeof value!=='string' || value.length>254 || /[^\x21-\x7e]/.test(value)) return false
  const [local,domain,...extra]=value.split('@')
  return !extra.length && local.length<=64 && /^[\w%+'-]+(?:\.[\w%+'-]+)*$/.test(local)
    && !!domain && /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i.test(domain)
    && /\.[a-z]{2,}$/i.test(domain)
}

const escape = value => String(value).replace(/[&<>"']/g,ch=>({
  '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
})[ch])

export function message(doc,bytes,to=doc.delivery.to) {
  const {reference,stage,customer,business:b,checkIn,checkOut,guests,deadline,delivery}=doc
  const paid=stage==='paid'
  requireValid(mailbox(to) && (paid ? mailbox(delivery.bcc) : delivery.bcc===null)
    && /^(?:TEST-)?[A-Z][A-Z0-9]{0,11}-\d{4}-\d{4,}$/.test(reference),'Invalid email details')
  const heading=paid?'Full payment received':'Booking confirmed'
  const subject=heading+' – The Way Home | '+reference
  const nights=(Date.parse(checkOut)-Date.parse(checkIn))/86400000
  const sections=[
    ['Dear '+customer.name.replace(/\s+/g,' ')+','],
    [paid?'Thank you for your payment. We are pleased to confirm that your accommodation booking at The Way Home has been paid in full.'
      :'Thank you for choosing The Way Home. We are pleased to confirm your reservation at The Cottage.'],
    ['Your booking details:', 'Check-in: '+longDate(checkIn),'Check-out: '+longDate(checkOut),
      'Number of nights: '+nights,'Number of guests: '+guests,'Booking reference: '+reference],
    ['Payment summary:', 'Total accommodation cost: '+money(doc.agreedTotalCents),
      (paid?'Total payments received: ':'Total payment received: ')+money(doc.totalPaidCents),
      'Outstanding balance: '+money(doc.outstandingCents)]
  ]
  if(doc.production) {
    sections[3].push('Invoice reference: '+reference)
    if(doc.agreement?.enabled && doc.registration) sections[3].push('VAT registration: '+doc.registration)
  }
  if(!paid && doc.outstandingCents>0 && !doc.cancelled) {
    sections[3].push('Remaining payment deadline: '+longDate(deadline))
    sections.push([b.instructions?.trim() || 'Please arrange payment of the outstanding balance by the stated deadline, using your invoice reference as the payment reference.'])
    if(b.bank && b.number) sections.push(['Banking details:', 'Bank: '+b.bank,b.holder && 'Account holder: '+b.holder,
      'Account number: '+b.number,b.accountType && 'Account type: '+b.accountType,b.branch && 'Branch code: '+b.branch,
      'Payment reference: '+reference].filter(Boolean))
  }
  sections.push([paid?'Your final paid invoice is attached for your records.':'Your deposit confirmation is attached for your records.'],
    ['We look forward to welcoming you to The Way Home.'],['Kind regards,','The Way Home'],
    [b.address,b.email,b.phone,b.mobile,b.website])
  const text=sections.map(lines=>lines.join('\n')).join('\n\n')
  const html='<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"></head>'+
    '<body style="margin:0;background:#f6f3eb;color:#203b3a;font:16px/1.55 Arial,sans-serif">'+
    '<div style="max-width:600px;margin:auto;background:white;overflow-wrap:anywhere">'+
    '<div style="background:#425c4a;color:#fff8e6;padding:24px;font:24px Georgia,serif">The Way Home<br>'+heading+'</div>'+
    '<div style="padding:8px 22px 22px">'+sections.map(lines=>{
      const block=lines[0].endsWith(':')
      return '<p style="'+(block?'background:#f6f3eb;padding:14px':'margin:18px 0')+'">'+
        lines.map((v,i)=>block && !i?'<strong>'+escape(v)+'</strong>':escape(v)).join('<br>')+'</p>'
    }).join('')+'</div></div></body></html>'
  return {from:sender,replyTo:sender.address,to,...(paid?{bcc:delivery.bcc}:{}),subject,text,html,
    attachments:[{filename:reference+'-v'+doc.version+'.pdf',content:bytes,contentType:'application/pdf'}]}
}
