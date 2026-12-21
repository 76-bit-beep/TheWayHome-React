import {today} from '../functions/business.js'
import {conflictReason} from '../functions/ledger.js'
import {businessOverview,monthlyReceipts} from '../src/utils/businessOverview.js'
import assert from 'node:assert/strict'
import process from 'node:process'
import {createServer} from 'vite'
import {chromium} from 'playwright-core'
import {getFirestore} from 'firebase-admin/firestore'
import {getAuth} from 'firebase-admin/auth'
import {initializeApp} from 'firebase-admin/app'
import {randomUUID} from 'node:crypto'
if(process.env.GCLOUD_PROJECT !== 'demo-thewayhome' || process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8081'
  || process.env.FIREBASE_AUTH_EMULATOR_HOST!=='127.0.0.1:9099') throw Error('local only')
const password=randomUUID()
const email='browser@example.test'
await getAuth(initializeApp({projectId:'demo-thewayhome'})).createUser({uid:'qCMUIllRSgRmTucv7Tlqz5PJ3gl2',email,password})
const server=await createServer({mode:'finance',server:{host:'127.0.0.1',port:5190,strictPort:true}})
await server.listen()
const browser=await chromium.launch({channel:'chrome',headless:true})
const p=await browser.newPage({viewport:{width:375,height:810}})
p.setDefaultTimeout(11000)
const errors = []
p.on('pageerror', err => errors.push(err.message))
p.on('dialog',d=>d.accept())
const click=name=>p.getByRole('button',{name,exact:true}).click()
const db=getFirestore()
const call=cmd=>p.evaluate(async data=>(await import('/src/utils/adminFinance.js')).finance(data),cmd)
const day=today()
const booking=(sourceId,type,extra={})=>({type,source:'bookings',sourceId,...extra})
const catalog=()=>call({type:'invoices'})
const dialog=p.getByRole('dialog',{name:'Cancel Reservation'})
const panel=p.locator('.payments:visible')
const row=name=>p.locator('.booking-summary:visible').filter({hasText:name})
try {
  await p.goto('http://127.0.0.1:5190/admin/index.html')
  await p.locator('#admin-email').fill(email)
  await p.locator('#admin-password').fill(password)
  await click('Sign In')
  await p.getByRole('button',{name:'Confirmed Reservations (0)'}).waitFor()
  const {version}=await call({type:'standard',rate:400,version:null})
  async function create(name,n,amount,status='confirmed',month='2034-05'){
    const id=randomUUID()
    return call({source:'bookingRequests',sourceId:id,operationId:id,type:'manual',manualStatus:status,
      guestName:name,email:'guest@example.test',guests:2,phone:'12345',notes:'',
      checkIn:month+'-0'+n,checkOut:month+'-0'+(n+1),agreedTotal:800,originalQuotedTotal:800,
      version,unit:'percentage',value:5000,zeroApproved:false,reason:'',complimentary:false,
      belowApproved:!amount,receipt:amount?{amount:String(amount),receivedOn:day,method:'EFT',reference:randomUUID()}:null})
  }
  const pending=await create('Pending Guest',1,200,'pending')
  const stays=[]
  const amounts=[600,800,600,0,800,400]
  for(const [i,name] of ['Full Guest','Partial Guest','Retain Guest','Unpaid Guest','Paid Guest','Deposit Guest'].entries()){
    const {bookingId}=await create(name,i+1,amounts[i])
    stays.push({bookingId,name})
  }
  const decline={source:'bookingRequests',sourceId:pending.requestId,type:'refund',decline:true,
    method:'EFT',refundedOn:day,reason:conflictReason,reference:randomUUID(),amount:'200',
    operationId:randomUUID(),revision:pending.requestId,acknowledged:true}
  await call(decline)
  await call(decline)
  const standalone=(await catalog()).find(r=>r.bookingId===pending.requestId)
  assert.equal(standalone.documents.length,1)
  assert.equal(standalone.documents[0].title,'Refund confirmation')
  assert.equal(standalone.documents[0].status,'Ready')
  assert.equal(standalone.balance,0)
  assert.equal((await db.collection('invoices').get()).size,6)
  const id=stays[0].bookingId
  const revision=(await call(booking(id,'inspect'))).revision
  const invalid=booking(id,'refund',{revision,amount:'601',cancel:'full',acknowledged:true,
    reference:randomUUID(),method:'Cash',reason:'Cancellation',refundedOn:day})
  await assert.rejects(call(invalid),/exceeds/)
  await assert.rejects(call({...invalid,amount:'600',acknowledged:false}),/Confirm/)
  assert.equal((await db.doc('publicAvailability/2034-05-01').get()).data().bookingId,id)
  const initial=(await catalog()).find(r=>r.bookingId===id).documents[0]
  await click('Confirmed Reservations (6)')
  for(const [i,{bookingId,name}] of stays.entries()){
    await row(name).click()
    if(i===0){
      await panel.getByText('Advanced Payment Options',{exact:true}).click()
      await click('Record Refund')
      await click('Enter refund details')
      const advanced=p.getByRole('dialog',{name:'Record refund'})
      await advanced.getByLabel('Refund amount').fill('100')
      await advanced.getByLabel('Transaction reference').fill('Independent')
      await advanced.getByLabel('Refund reason').fill('Returned to guest')
      await click('Confirm')
      await panel.getByText('Refund recorded.').waitFor()
      await assert.rejects(call({...invalid,amount:'500'}),/changed/)
    }
    await click('Cancel reservation')
    await dialog.waitFor()
    if(i===2)await dialog.getByLabel('Refund option').selectOption('retain')
    if(i===3)assert.equal(await dialog.getByLabel('Refund option').count(),0)
    if(i!==2 && i!==3){
      if(i===1){
        await dialog.getByLabel('Refund option').selectOption('partial')
        await dialog.getByLabel('Refund amount').fill('300')
        await dialog.getByText(/Net amount retained.*500.00/).waitFor()
      }else assert.equal(await dialog.getByLabel('Refund amount').inputValue(),(i?amounts[i]:500).toFixed(2))
      assert.equal(await dialog.getByLabel('Refund date').inputValue(),day)
      assert.equal(await dialog.getByLabel('Refund method').inputValue(),'EFT')
      assert.ok(await dialog.getByRole('button',{name:'Refund & Cancel'}).isDisabled())
      await dialog.getByRole('checkbox').check()
      await click('Refund & Cancel')
    }else await dialog.getByRole('button',{name:'Cancel Reservation'}).click()
    await row(name).waitFor({state:'hidden'})
    const stay=(await db.doc('bookings/'+bookingId).get()).data()
    assert.equal(stay.status,'cancelled')
    assert.equal((await db.doc('publicAvailability/'+stay.checkIn).get()).exists,false)
    const account=await call(booking(bookingId,'inspect'))
    assert.equal(account.totalPaidCents,[0,50000,60000,0,0,0][i])
    assert.equal(account.totalRefundedCents,[60000,30000,0,0,80000,40000][i])
    if(account.totalRefundedCents){
      const current=(await catalog()).find(r=>r.bookingId===bookingId)
      assert.equal(current.balance,0)
      assert.equal(current.documents.at(-1).title,'Credit note')
      assert.equal(current.documents.at(-1).status,'Ready')
    }
    assert.equal(monthlyReceipts([{...stay,id:bookingId}],{['bookings'+bookingId]:
      {revision:stay.financeRevision,data:account}},day.slice(0,7)),account.totalPaidCents)
    console.log(name,'released and reconciled')
  }
  const full=(await catalog()).find(r=>r.bookingId===id)
  assert.equal(full.balance,0)
  assert.equal(full.documents.length,3)
  assert.equal(full.documents[0].hash,initial.hash)
  const last=full.documents.at(-1)
  assert.equal(last.title,'Credit note')
  const job=(await db.doc('documentJobs/'+last.id).get()).data()
  assert.equal(job.refund.invoice,full.reference)
  assert.equal(job.refund.previousCents,10000)
  assert.equal(job.outstandingCents,0)
  const cmd=(await db.doc('financialOperations/'+last.id).get()).data().command
  await call(cmd)
  await call({type:'retryPdf',id:last.id})
  assert.equal((await catalog()).find(r=>r.bookingId===id).documents.at(-1).hash,last.hash)
  assert.equal((await call(booking(id,'inspect'))).history.length,3)
  await p.locator('.admin-archive > summary').click()
  await row('Full Guest').click()
  await panel.locator('.booking-invoice > summary').click()
  await click('Invoice History')
  const latest=panel.locator('.invoice-version').first()
  await latest.getByText(/Credit note/).waitFor()
  await latest.getByRole('button',{name:'View PDF'}).click()
  await latest.locator('iframe').waitFor()
  await p.locator('.invoices > summary').click()
  await p.locator('.invoices').getByText(new RegExp(full.reference)).first().click()
  const [file]=await Promise.all([p.waitForEvent('download'),
    p.locator('.invoices .invoice-version:visible').first().getByRole('button',{name:'Download PDF'}).click()])
  assert.equal(file.suggestedFilename(),last.refundReference+'.pdf')
  const future=await create('Future Stay',7,800)
  const owing=await create('Outstanding Stay',1,400,'confirmed','2025-03')
  const completed=await create('Completed Stay',2,800,'confirmed','2025-03')
  for(const entry of [future,owing]){
    const view=await call(booking(entry.bookingId,'inspect'))
    assert.equal(view.archiveReady,false)
    await assert.rejects(call(booking(entry.bookingId,'archive',{revision:view.revision,archiveRevision:null})),/checkout/)
  }
  const key=completed.bookingId
  const snapshot=async()=>{
    const stay={id:key,...(await db.doc('bookings/'+key).get()).data()}
    const data=await call(booking(key,'inspect'))
    const balances={['bookings'+key]:{revision:stay.financeRevision,data}}
    return {history:data.history,invoice:(await catalog()).find(r=>r.bookingId===key),
      lock:(await db.doc('publicAvailability/2025-03-02').get()).updateTime.toMillis(),
      report:businessOverview([stay],[],balances,'2025-03-10',0),
      receipts:monthlyReceipts([stay],balances,day.slice(0,7))}
  }
  const before=await snapshot()
  assert.equal(before.report.nights,1)
  assert.equal(before.receipts,80000)
  await row('Completed Stay').click()
  await click('Archive Booking')
  await p.getByRole('dialog').getByRole('button',{name:'Archive Booking'}).click()
  await p.getByLabel('Show reservations').selectOption('archived')
  await row('Completed Stay').getByText(/Archived/).waitFor()
  assert.equal(await row('Full Guest').count(),0)
  assert.deepEqual(await snapshot(),before)
  await row('Completed Stay').click()
  await click('Restore Booking')
  await p.getByRole('dialog').getByRole('button',{name:'Restore Booking'}).click()
  await row('Completed Stay').getByText('Confirmed',{exact:true}).waitFor()
  assert.deepEqual(await snapshot(),before)
  console.log('Archive eligibility, filter, restore, occupancy, availability and financial history passed')
  assert.deepEqual(errors,[])
  console.log('Refund history, credit notes, confirmation, replay and PDF access passed')
} catch(error){
  console.error((await p.locator('body').innerText()).slice(-650))
  throw error
} finally {
  await browser.close()
  await server.close()
}
