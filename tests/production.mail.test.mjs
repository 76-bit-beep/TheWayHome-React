import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createRequire} from 'node:module'
import process from 'node:process'
import {eligible,productionPolicy,bindProductionMail,smtpSecret,smtpDelivery} from '../functions/productionMail.js'
import {defaults} from '../functions/business.js'
import {execute} from '../functions/store.js'
import {generate} from '../functions/documents.js'
import {changePricing} from '../functions/pricingStore.js'
import {emailAction} from '../functions/delivery.js'
import {productionfinance,ownerreview,financialOperation} from '../functions/index.js'

const backend=createRequire(new URL('../functions/package.json',import.meta.url))
const secret={SMTP_FROM:'info@thewayhome.co.za',SMTP_REPLY_TO:'info@example.test',
  SMTP_USER:'test',SMTP_SECRET:'test',SMTP_HOST:'smtp.example.test',SMTP_PORT:'587',
  SMTP_TLS:'starttls',SENDER_VERIFIED:true,TEST_RECIPIENT:'test@example.test'}

test('Only production binds SMTP and delivery fails closed for invalid config and old events',()=>{
  assert.equal(productionfinance.__endpoint.secretEnvironmentVariables[0].key,'TWH_SMTP')
  for(const endpoint of [ownerreview,financialOperation]) assert.ok(!endpoint.__endpoint.secretEnvironmentVariables?.length)
  assert.throws(()=>bindProductionMail({projectId:'demo-thewayhome',databaseId:'(default)'},{}))
  assert.throws(()=>bindProductionMail({projectId:'thewayhome-f20bd',databaseId:'owner-review'},{}))
  for (const patch of [{SMTP_FROM:'other@example.test'},{SENDER_VERIFIED:false},{TEST_RECIPIENT:''}]) {
    assert.throws(()=>smtpDelivery({...secret,...patch},'test-recipient'))
  }
  const policy={mode:'live',revision:'release'}
  const row={mode:'live',release:'release',createdAt:{toMillis:()=>1000}}
  assert.equal(eligible(row,policy,2000),true)
  for(const patch of [{mode:'held'},{mode:'test-recipient'},{mode:undefined},{release:'old'}]) {
    assert.equal(eligible({...row,...patch},policy,2000),false)
  }
  assert.equal(eligible(row,policy,601000),false)
  assert.equal(productionPolicy({}).mode,'held')
})

test('Demo-only ledger, production document policy and mocked SMTP isolate held, test and live events',async t=>{
  assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8081')
  assert.equal(process.env.GCLOUD_PROJECT,'demo-thewayhome')
  const {initializeApp,deleteApp}=backend('firebase-admin/app')
  const app=initializeApp({projectId:'demo-thewayhome'},randomUUID())
  t.after(()=>deleteApp(app))
  const local=backend('firebase-admin/firestore').getFirestore(app)
  // Only the policy sees production identifiers. All references and transactions belong to the emulator.
  const db={projectId:'thewayhome-f20bd',databaseId:'(default)'}
  for(const key of ['doc','collection','getAll','runTransaction']) db[key]=local[key].bind(local)
  const sent=[]
  t.mock.method(smtpSecret,'value',()=>secret)
  const create=options=>{
    assert.equal(options.requireTLS,true)
    assert.equal(options.tls.rejectUnauthorized,true)
    return {sendMail:async mail=>{
      sent.push(mail)
      return {accepted:[mail.to,mail.bcc].filter(Boolean)}
    }}
  }
  const config={...defaults,copy:'copy@example.test'}
  assert.equal(config.depositBps,5000)
  await db.doc('privateBusiness/settings').set({values:config})
  await db.doc('pricingSettings/default').set({nightlyRate:400,minimumStay:1,currency:'ZAR'})
  const {version}=await changePricing(db,{type:'vat',version:null,enabled:true,bps:1500,method:'inclusive',
    approved:true,registration:'4000000000',operationId:randomUUID()},'test')
  for(const [index,mode] of ['held','test-recipient','live'].entries()) {
    bindProductionMail(db,{TWH_EMAIL_MODE:mode,K_REVISION:'test-'+index},create)
    assert.equal(productionPolicy(db).mode,mode)
    const sourceId=randomUUID()
    const request={source:'bookingRequests',sourceId}
    const checkIn='2037-01-0'+(index*2+1),checkOut='2037-01-0'+(index*2+2)
    await execute(db,{...request,type:'manual',version,operationId:sourceId,guestName:'Sample',phone:'',
      email:'guest@example.test',notes:'',guests:2,checkIn,checkOut,originalQuotedTotal:800,agreedTotal:800,
      method:'inclusive',unit:'percentage',value:5000,zeroApproved:false,reason:''},'test')
    const payment={type:'payment',method:'EFT',receivedOn:'2026-01-01',amount:'400'}
    const first=randomUUID(),last=randomUUID()
    const {bookingId}=await execute(db,{...request,...payment,operationId:first,reference:'deposit',confirmBooking:true},'test')
    const before=sent.length
    await Promise.all([generate(db,first),generate(db,first)])
    await execute(db,{source:'bookings',sourceId:bookingId,...payment,operationId:last,reference:'balance'},'test')
    await generate(db,last)
    await generate(db,last)
    const invoice=(await db.doc('issuedDocuments/'+last).get()).data()
    const event=db.doc('emailQueue/'+invoice.delivery.eventId)
    assert.equal(invoice.registration,'4000000000')
    assert.equal(invoice.stage,'paid')
    assert.equal(invoice.requiredDepositCents,40000)
    const outcome=(await event.get()).data()
    assert.equal(outcome.state,mode==='held'?'held':'accepted',outcome.detail)
    await assert.rejects(emailAction(db,{type:'resendEmail'},'test'),/disabled/)
    if(mode==='held') {
      bindProductionMail(db,{TWH_EMAIL_MODE:'live',K_REVISION:'next'},create)
      await generate(db,last)
      assert.equal(sent.length,before)
      continue
    }
    assert.equal(sent.length,before+2)
    const [deposit,final]=sent.slice(before)
    assert.match(deposit.text,/deposit confirmation/)
    assert.match(final.text,/final paid invoice/)
    for(const mail of [deposit,final]) {
      assert.equal(mail.from.address,secret.SMTP_FROM)
      assert.ok(mail.text.includes(invoice.reference))
      assert.ok(mail.text.includes(invoice.registration))
      assert.equal(mail.attachments[0].content.subarray(0,4).toString(),'%PDF')
      assert.equal(mail.to,mode==='live'?'guest@example.test':secret.TEST_RECIPIENT)
    }
    assert.equal(deposit.bcc,undefined)
    assert.equal(final.bcc,mode==='live'?config.copy:undefined)
  }
})
