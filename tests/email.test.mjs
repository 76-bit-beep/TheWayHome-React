import test from 'node:test'
import assert from 'node:assert/strict'
import {sample} from './sampleInvoice.mjs'
import {capture,smtpAdapter,smtpOptions} from '../functions/mailTransport.js'
import {mailbox,message} from '../functions/email.js'
import {renderPdf} from '../functions/pdf.js'
import {longDate,money} from '../functions/format.js'

const settings={SMTP_HOST:'smtp.example.test',SMTP_PORT:'587',SMTP_TLS:'starttls',SMTP_USER:'owner',
  SMTP_SECRET:'test-only',SMTP_FROM:'info@example.test',SMTP_REPLY_TO:'info@example.test'}
test('Dates and money are shared across PDF and email',()=>{
  assert.equal(money(276000),'R2,760.00')
  assert.equal(money(-138000),'-R1,380.00')
  assert.equal(longDate('2026-12-22'),'22 December 2026')
})
test('Guest-only deposit and final BCC capture contain the original PDF and escaped HTML',async()=>{
  for(const stage of ['deposit','paid']) {
    const doc=sample(stage)
    doc.business={...doc.business,bank:'Example Bank',number:'0000012345',instructions:'Use your invoice reference.'}
    doc.customer.name='<img src=x> & Guest'
    doc.delivery={to:doc.customer.email,bcc:stage==='paid'?doc.business.copy:null}
    const bytes=await renderPdf(doc)
    const mail=message(doc,bytes)
    assert.equal(mail.subject,(stage==='paid'?'Full payment received':'Booking confirmed')+' – The Way Home | TWH-2026-0001')
    assert.match(mail.html,/&lt;img src=x&gt; &amp; Guest/)
    assert.doesNotMatch(mail.html,/<img|<script/)
    assert.equal(mail.bcc,stage==='paid'?'info@thewayhome.co.za':undefined)
    assert.ok(mail.text.includes(stage==='paid'?'Outstanding balance: R0.00':'Remaining payment deadline: 15 December 2026'))
    for(const field of ['Example Bank','0000012345','Use your invoice reference.'])
      assert.equal(mail.text.includes(field),stage==='deposit')
    assert.doesNotMatch(mail.text,/Branch code|Account type|Account holder/)
    assert.match(mail.text,/R2,760.00/)
    assert.equal(mail.attachments[0].content,bytes)
    const result=await capture(mail)
    assert.equal(result.state,'captured')
    const mime=result.mime.toString()
    assert.match(mime,/Content-Type: application\/pdf/)
    assert.ok(mime.replace(/\s/g,'').includes(Buffer.from(bytes).toString('base64')))
  }
})
test('Address and SMTP validation, rejection, ambiguity and partial acceptance',async()=>{
  for(const address of ['x@y.z\nBCC:bad@example.test','A <x@example.test>','a@b.test,c@d.test','a..b@c.test','x@y.test\r\n','x',''])
    assert.equal(mailbox(address),false)
  for(const patch of [{SMTP_FROM:'x\n'},{SMTP_TLS:'off'},{SMTP_PORT:'0'},{SMTP_SECRET:''}])
    assert.throws(()=>smtpOptions({...settings,...patch}))
  assert.equal(smtpOptions(settings).requireTLS,true)
  const mail={to:'guest@example.test',bcc:'owner@example.test'}
  for(const [response,state] of [[{accepted:[mail.to]},'uncertain'],[{accepted:[mail.to,mail.bcc]},'accepted'],
    [{command:'DATA',code:'ETIMEDOUT'},'uncertain'],[{responseCode:550},'failed']]) {
    const send=smtpAdapter(settings,{sendMail:async()=>{if(response.accepted)return response;throw response}})
    assert.deepEqual(await send(mail),{state})
  }
})
