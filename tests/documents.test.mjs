import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import process from 'node:process'
import {randomUUID} from 'node:crypto'
import {deadline,defaults,overdue,today} from '../functions/business.js'
import {sample} from './sampleInvoice.mjs'
import {renderPdf} from '../functions/pdf.js'
import {generate,documents} from '../functions/documents.js'
import {execute} from '../functions/store.js'
import {changePricing} from '../functions/pricingStore.js'
const backend=createRequire(new URL('../functions/package.json',import.meta.url))
const {PDFDocument}=backend('pdf-lib')

test('South African calendar, seven days, immediate payment and overdue balances',()=>{
  assert.equal(today(Date.parse('2026-12-31T22:00:00Z')),'2027-01-01')
  assert.equal(deadline('2028-03-05',7,'2028-02-01'),'2028-02-27')
  assert.equal(deadline('2028-03-05',7,'2028-03-02'),'2028-03-02')
  assert.equal(overdue('2028-02-27',1,'2028-02-28'),true)
  assert.equal(overdue('2028-02-27',0,'2028-02-28'),false)
  assert.equal(overdue('2028-02-27',1,'2028-02-27'),false)
})

test('A4 receipts render VAT snapshots and paginate long histories',async()=>{
  for(const method of [null,'inclusive','exclusive']) {
    const data=sample('deposit',method)
    assert.equal(data.agreedTotalCents,method==='exclusive'?276000:240000)
    assert.equal((await PDFDocument.load(await renderPdf(data))).getPageCount(),1)
  }
  const data=sample('paid')
  data.history=Array.from({length:130},(_,i)=>({...data.history[0],date:String(i),reference:'x'.repeat(250)}))
  const pdf=await PDFDocument.load(await renderPdf(data))
  assert.ok(pdf.getPageCount()>4)
  for(const page of pdf.getPages()) assert.equal(Math.round(page.getHeight()),842)
})

test('Rendering failure preserves confirmation, retry freezes the original ledger and events',async t=>{
  assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8081')
  assert.equal(process.env.GCLOUD_PROJECT,'demo-thewayhome')
  const {initializeApp,deleteApp}=backend('firebase-admin/app')
  const app=initializeApp({projectId:process.env.GCLOUD_PROJECT},randomUUID())
  t.after(()=>deleteApp(app))
  const db=backend('firebase-admin/firestore').getFirestore(app)
  const actor='test'
  const previous = (await db.doc('pricingSettings/default').get()).data()

  const {version}=await changePricing(db,{type:'standard',version:previous?.version ?? null,rate:400,operationId:randomUUID()},actor)
  const sourceId=randomUUID()
  const request={source:'bookingRequests',sourceId}
  await execute(db,{...request,type:'manual',version,operationId:sourceId,guestName:'Sample',phone:'',email:'sample@example.test',
    notes:'',guests:2,checkIn:'2035-03-10',checkOut:'2035-03-11',originalQuotedTotal:800,agreedTotal:800,
    unit:'percentage',value:2500,zeroApproved:false,reason:''},actor)
  const id=randomUUID()
  const payment={type:'payment',method:'EFT',receivedOn:'2026-01-01'}
  const {bookingId}=await execute(db,{...request,...payment,amount:'200',operationId:id,reference:'deposit',confirmBooking:true},actor)
  await assert.rejects(generate(db,id,()=>{throw Error('render')}),/generation failed/)
  assert.equal((await db.doc('bookings/'+bookingId).get()).data().status,'confirmed')
  const final=randomUUID()
  await execute(db,{source:'bookings',sourceId:bookingId,...payment,amount:'600',operationId:final,reference:'balance'},actor)
  let count
  await generate(db,id,data=>{count=data.history.length;return renderPdf(data)})
  assert.equal(count,1)
  await generate(db,final)
  const issued=async key=>(await db.doc('issuedDocuments/'+key).get()).data()
  const first=await issued(id)
  assert.equal(first.requiredDepositCents,20000)
  assert.equal(first.delivery.bcc,null)
  assert.equal((await issued(final)).delivery.bcc,defaults.copy)
  assert.equal(first.reference,(await issued(final)).reference)
  await documents(db,{type:'retryPdf',id,operationId:randomUUID()},actor)
  assert.equal((await issued(id)).hash,first.hash)
})
