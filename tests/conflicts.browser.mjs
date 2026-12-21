import assert from 'node:assert/strict'
import process from 'node:process'
import {randomUUID} from 'node:crypto'
import {createServer} from 'vite'
import {chromium} from 'playwright-core'
import {initializeApp} from 'firebase-admin/app'
import {getAuth} from 'firebase-admin/auth'
import {post, conflictReason} from '../functions/ledger.js'
import {getFirestore} from 'firebase-admin/firestore'

if (process.env.GCLOUD_PROJECT !== 'demo-thewayhome' ||
  process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8081' ||
  process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9099') throw Error('Local emulators only')

const app = initializeApp({projectId:'demo-thewayhome'})
const password = randomUUID()
const email = 'conflicts@example.test'
await getAuth(app).createUser({uid:'qCMUIllRSgRmTucv7Tlqz5PJ3gl2',email,password})
const db = getFirestore(app)

const url='http://127.0.0.1:5190'
const server=await createServer({mode:'finance',server:{host:'127.0.0.1',port:5190,strictPort:true}})
await server.listen()
const browser=await chromium.launch({channel:'chrome',headless:true})
const admin=await browser.newPage({viewport:{width:768,height:1024}})
const customer=await browser.newPage()
admin.on('dialog',d=>d.accept())
const errors=[]
for(const page of [admin,customer]) {
  page.setDefaultTimeout(12000)
  page.on('pageerror',err=>errors.push(err.message))
}
const call=data=>admin.evaluate(async command=>{
  const {finance}=await import('/src/utils/adminFinance.js')
  return finance(command)
},data)
const today=new Date(Date.now()+7200000)
const date=day=>new Date(Date.UTC(today.getUTCFullYear(),today.getUTCMonth()+1,day)).toISOString().slice(0,10)
const details={guests:2,email:'sample@example.test',phone:'0123456789',notes:'Keep guest information'}
const receipt=amount=>({amount,method:'EFT',receivedOn:today.toISOString().slice(0,10),reference:'Test deposit'})
const row=name=>admin.locator('.pending-section .booking-summary').filter({hasText:name})
const panel=admin.locator('.pending-section .payments:visible')
const warning='Dates no longer available'
const explanation='These dates conflict with an existing confirmed reservation. Arrange alternative dates or decline this request.'
const combined='Deposit Received – Confirm Booking'
const customerDay=n=>customer.locator('.booking-date').nth(n-1)
const calendar=admin.locator('#admin-availability-calendar')
async function checkDay(n,colour,booked) {
  const button=calendar.locator('button[aria-pressed]').nth(n-1)
  await button.waitFor()
  assert.equal(await button.evaluate(el=>el.style.backgroundColor),colour)
  await customer.locator('.booking-date').nth(n-1).waitFor()
  await customer.waitForFunction(([n,booked])=>{
    const button=document.querySelectorAll('.booking-date')[n-1]
    return button?.disabled===booked && button.classList.contains('booked')===booked
  },[n,booked])
  assert.doesNotMatch(await customerDay(n).getAttribute('aria-label'),/pending/i)
}
const amber='rgb(253, 230, 138)', red='rgb(254, 202, 202)', green='rgb(220, 252, 231)'
try {
  await admin.goto(url+'/admin/index.html')
  await admin.locator('#admin-email').fill(email)
  await admin.locator('#admin-password').fill(password)
  await admin.getByRole('button',{name:'Sign In'}).click()
  await admin.getByText('Advanced Options',{exact:true}).waitFor()
  const {version}=await call({type:'standard',rate:400,version:null})
  async function pending(guestName,start,end,amount) {
    const id=randomUUID()
    await call({...details,guestName,checkIn:date(start),checkOut:date(end),source:'bookingRequests',
      type:'manual',sourceId:id,operationId:id,version,originalQuotedTotal:(end-start)*800,agreedTotal:800,
      complimentary:false,unit:'percentage',value:5000,zeroApproved:false,reason:'',
      manualStatus:'pending',belowApproved:false,receipt:amount?receipt(amount):null})
    return id
  }
  const first=await pending('Request A',10,12,'400')
  const second=await pending('Request B',10,12,'400')
  const partial=await pending('Partial deposit',11,13,'150')
  await pending('Checkout arrival',12,14)
  await pending('Earlier departure',8,10)
  const unpaid=await pending('Unpaid request',10,12)
  const snapshot=async id=>{
    const request=(await db.doc('bookingRequests/'+id).get()).data()
    const account=db.doc('bookingAccounts/'+request.accountId)
    return {request,ledger:(await account.get()).data(),entries:(await account.collection('payments').get()).docs.map(doc=>doc.data())}
  }
  const before=await snapshot(partial)
  assert.equal(before.ledger.totalPaidCents,15000)
  const headers=admin.locator('[aria-controls="admin-availability-calendar"],.pending-section h2 button,.confirmed-section h2 button,.due-section h2 button,.admin-archive > summary,.invoices > summary,.admin-advanced:not(.invoices) > summary')
  const due=admin.locator('.due-section h2 button')
  const pendingToggle=admin.locator('.pending-section h2 button')
  const confirmedToggle=admin.locator('.confirmed-section h2 button')
  await due.filter({hasText:'(6)'}).waitFor()
  assert.equal(await headers.count(),7)
  const expanded=el=>el.tagName==='SUMMARY'?el.parentElement.open:el.getAttribute('aria-expanded')==='true'
  for(let i=0;i<7;i++) assert.equal(await headers.nth(i).evaluate(expanded),false)
  for(const [width,height] of [[1440,1050],[768,1120],[375,950]]) {
    await admin.setViewportSize({width,height})
    const toolbar=await admin.locator('.booking-toolbar').boundingBox()
    const add=await admin.locator('#add-manual').boundingBox()
    assert.ok(Math.abs(toolbar.x+toolbar.width-add.x-add.width)<1)
    const block=await admin.getByRole('button',{name:'Block Dates'}).boundingBox()
    assert.ok(block.x+block.width<=add.x && Math.abs(block.y-add.y)<5)
    assert.ok(width===375 ? add.width>block.width : add.width>220 && add.width<250)
    assert.ok(await admin.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    if(process.env.TWH_SCREENSHOTS) await admin.screenshot({path:process.env.TWH_SCREENSHOTS+'/dashboard-'+width+'.png',fullPage:true})
  }
  await admin.setViewportSize({width:768,height:1024})
  for(let i=0;i<7;i++) await headers.nth(i).click()
  for(let i=0;i<7;i++) assert.ok(await headers.nth(i).evaluate(expanded))
  for(let i=6;i>=0;i--) await headers.nth(i).click()
  await pendingToggle.click()
  await row('Unpaid request').waitFor()
  assert.equal(await admin.locator('.pending-section .booking-summary').count(),6)
  assert.equal(await admin.locator('.date-conflict').count(),0)
  const toggle=admin.getByRole('button',{name:/Availability Calendar/})
  if(await toggle.getAttribute('aria-expanded')==='false') await toggle.click()
  await calendar.getByLabel('Next month').click()
  await customer.goto(url)
  await customer.locator('.booking-button').click()
  await customer.getByRole('dialog').getByLabel('Next month').click()
  await checkDay(10,amber,false)
  await checkDay(14,green,false)
  await row('Partial deposit').click()
  await panel.getByText(combined).click()
  const dialog=admin.getByRole('dialog')
  await dialog.waitFor()
  const confirm=sourceId=>call({source:'bookingRequests',sourceId,type:'confirm',complimentary:false})
  const results=await Promise.allSettled([confirm(first),confirm(second)])
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1)
  assert.match(results.find(r=>r.status==='rejected').reason.message,/Dates no longer available/)
  const {bookingId}=results.find(r=>r.status==='fulfilled').value
  const loser=results[0].status==='fulfilled'?'Request B':'Request A'
  await dialog.waitFor({state:'hidden'})
  await panel.getByText('Refund & Decline Booking').waitFor()
  assert.equal(await panel.getByText(/dates remain available/i).count(),0)
  await checkDay(10,red,true)
  await checkDay(11,red,true)
  await checkDay(12,amber,false)
  for(const name of [loser,'Partial deposit','Unpaid request']) await row(name).getByText(warning).waitFor()
  for(const name of ['Earlier departure','Checkout arrival']) assert.equal(await row(name).locator('.date-conflict').count(),0)
  assert.equal(await admin.getByText('Payment received — review before declining.',{exact:true}).count(),2)
  assert.equal(await admin.locator('.booking-summary .date-conflict').count(),3)
  for(const button of [combined,'Full Payment Received – Confirm Booking','Decline request']) {
    assert.equal(await panel.getByText(button,{exact:true}).count(),0)
  }
  await assert.rejects(call({source:'bookingRequests',sourceId:partial,type:'payment',...receipt('250'),
    reference:'Blocked payment',shortcut:'deposit',confirmBooking:true}),/No payment recorded/)
  await assert.rejects(call({source:'bookingRequests',sourceId:partial,type:'decline'}),/Resolve recorded payments/)
  assert.deepEqual(await snapshot(partial),before)
  await row('Partial deposit').click()
  await row(loser).click()
  await panel.getByText('Refund & Decline Booking').waitFor()
  assert.equal(await panel.getByText('Confirm reservation',{exact:true}).count(),0)
  assert.equal(await panel.locator('.pending-part').count(),0)
  await admin.locator('.booking-details:visible').getByText(explanation).waitFor()
  const item=admin.locator('.pending-section .booking-item').filter({hasText:loser})
  for(const width of [768,375]) {
    await admin.setViewportSize({width,height:1024})
    assert.ok(await item.evaluate(el=>el.scrollWidth<=el.clientWidth+1 && el.getBoundingClientRect().right<=innerWidth))
    if(process.env.TWH_SCREENSHOTS) await item.screenshot({path:process.env.TWH_SCREENSHOTS+'/conflict-'+width+'.png'})
  }
  await admin.setViewportSize({width:768,height:1024})
  await row(loser).click()
  if(process.env.TWH_SCREENSHOTS) await admin.locator('.pending-section').screenshot({path:process.env.TWH_SCREENSHOTS+'/pending.png'})
  const stay={source:'bookings',sourceId:bookingId}
  await pendingToggle.filter({hasText:'(5)'}).waitFor()
  await confirmedToggle.filter({hasText:'(1)'}).waitFor()
  await due.filter({hasText:'(6)'}).click()
  const winnerName=loser==='Request A'?'Request B':'Request A'
  const dueRow=admin.locator('#due-list .booking-summary').filter({hasText:winnerName})
  const originalRow=admin.locator('#confirmed-list .booking-summary').filter({hasText:winnerName})
  await dueRow.click()
  await admin.locator('#due-list').getByText('Full Payment Received',{exact:true}).click()
  await dialog.getByText('Confirm',{exact:true}).click()
  await due.filter({hasText:'(5)'}).waitFor()
  assert.equal(await dueRow.count(),0)
  await confirmedToggle.click()
  await originalRow.getByText('Full payment received').waitFor()
  await originalRow.click()
  const originalPanel=admin.locator('#confirmed-list .payments')
  await originalPanel.getByText('Advanced Payment Options').click()
  await originalPanel.getByText('Record Refund').click()
  await originalPanel.getByText('Enter refund details').click()
  await dialog.getByLabel('Refund amount').fill('50')
  await dialog.getByLabel('Transaction reference').fill('Synthetic refund')
  await dialog.getByLabel('Refund reason').fill('Dashboard test')
  await dialog.getByText('Confirm',{exact:true}).click()
  await due.filter({hasText:'(6)'}).waitFor()
  await dueRow.getByText(/50.00 outstanding/).waitFor()
  assert.equal((await call({...stay,type:'inspect'})).history.length,3)
  await due.click()
  await originalRow.click()
  await confirmedToggle.click()
  console.log('Seven sections, payment, refund and count updates passed')
  async function move(start,end) {
    const record=(await db.doc('bookings/'+bookingId).get()).data()
    const {revision}=await call({...stay,type:'inspect'})
    await call({...stay,...details,guestName:record.guestName,type:'editBooking',revision,
      editRevision:record.editRevision??null,checkIn:date(start),checkOut:date(end)})
  }
  await move(15,17)
  await admin.locator('.date-conflict').first().waitFor({state:'detached'})
  await checkDay(10,amber,false)
  await checkDay(15,red,true)
  const source='bookingRequests'
  const refund=(sourceId,amount,revision=sourceId)=>({source,sourceId,type:'refund',decline:true,
    amount,revision,method:'EFT',reference:randomUUID(),operationId:randomUUID(),reason:conflictReason,
    acknowledged:true,refundedOn:today.toISOString().slice(0,10)})
  await assert.rejects(call(refund(partial,'150')),/Conflict changed/)
  await assert.rejects(call({source,sourceId:unpaid,type:'decline',conflict:true}),/Conflict changed/)
  const ten=await pending('Small payment',10,12,'10')
  const full=await pending('Fully paid',10,12,'800')
  const corrected=await pending('Corrected payment',10,12,'400')
  const extra=await call({source,sourceId:corrected,type:'payment',...receipt('20'),reference:'Correction'})
  await call({source,sourceId:corrected,type:'reversal',reverses:extra.paymentId,reason:'Duplicate'})
  // Earlier versions did not allow partial pending refunds. Seed prior ledger
  // entries in this isolated emulator only, using the real signed posting rules.
  async function priorRefund(name,amount) {
    const id=await pending(name,10,12,'400')
    const {ledger,request}=await snapshot(id)
    const account=db.doc('bookingAccounts/'+request.accountId)
    const command=refund(id,amount)
    delete command.decline
    delete command.acknowledged
    const entry=post(ledger,command)
    const batch=db.batch()
    batch.create(account.collection('payments').doc(command.operationId),
      {...command,...entry,recordedAt:new Date(),actorUid:'prior-admin'})
    batch.update(account,{...entry.summary,revision:command.operationId})
    batch.update(db.doc('bookingRequests/'+id),{financeRevision:command.operationId})
    await batch.commit()
    return id
  }
  const earlier=await priorRefund('Prior refund','150')
  const refunded=await priorRefund('Already refunded','400')
  await move(10,12)
  await row(loser).getByText(warning).waitFor()
  const confirmedBefore=(await db.doc('bookings/'+bookingId).get()).data()
  const invoicesBefore=(await db.collection('issuedDocuments').get()).size
  await assert.rejects(call({source,sourceId:partial,type:'payment',...receipt('10'),reference:'Blocked'}),/No payment recorded/)
  await assert.rejects(call({...refund(ten,'10'),acknowledged:false}),/external refund/)
  await assert.rejects(call(refund(ten,'9')),/full remaining/)
  await assert.rejects(call(refund(earlier,'400')),/Account changed/)
  const cmd=refund(ten,'10')
  const commands=[cmd,refund(ten,'10')]
  const race=await Promise.allSettled(commands.map(call))
  assert.equal(race.filter(r=>r.status==='fulfilled').length,1)
  const winner=race.findIndex(r=>r.status==='fulfilled')
  assert.deepEqual(await call(commands[winner]),race[winner].value)
  assert.equal((await snapshot(ten)).entries.length,2)
  const archive=admin.locator('.admin-archive')
  await archive.locator('summary').first().click()
  const archived=name=>archive.locator('.booking-summary').filter({hasText:name})
  const net=admin.locator('.overview-money:not(.due) strong')
  const capture=async (name,el)=>{
    for(const width of [375,768]) {
      await admin.setViewportSize({width,height:1024})
      assert.ok(await el.evaluate(node=>node.scrollWidth<=node.clientWidth+1 && node.getBoundingClientRect().right<=innerWidth))
      if(process.env.TWH_SCREENSHOTS) await el.screenshot({path:process.env.TWH_SCREENSHOTS+'/'+name+'-'+width+'.png'})
    }
  }
  for(const [name,id,amount] of [['Unpaid request',unpaid,0],['Already refunded',refunded,0],
    ['Fully paid',full,800],['Corrected payment',corrected,400],['Prior refund',earlier,250]]) {
    const original=await snapshot(id)
    await row(name).click()
    await panel.getByText('Remaining refundable amount').waitFor()
    const label='R'+amount.toFixed(2)
    assert.equal(await panel.locator('.bill-line').filter({hasText:'Remaining refundable amount'}).locator('dd').innerText(),label)
    await net.filter({hasText:/R/}).waitFor()
    const previous=Number((await net.innerText()).replace(/\D/g,''))
    if(amount) await row(name).getByText(label+' refundable').waitFor()
    if(!amount) {
      await panel.getByText('Decline Booking',{exact:true}).click()
    } else {
      const open=panel.getByText('Refund & Decline Booking',{exact:true})
      await open.click()
      const confirmRefund=dialog.getByRole('button',{name:'Confirm Refund & Decline'})
      assert.ok(await confirmRefund.isDisabled())
      assert.equal(await dialog.getByLabel('Refund date').inputValue(),cmd.refundedOn)
      await dialog.getByText('Refund amount '+label).waitFor()
      if(id===earlier) {
        await dialog.getByText('Back').click()
        assert.deepEqual(await snapshot(id),original)
        await capture('payments',admin.locator('.pending-section .booking-item').filter({hasText:name}))
        await open.click()
        await capture('refund',dialog)
      }
      await dialog.getByLabel('Refund method').selectOption('Cash')
      await dialog.getByRole('checkbox').check()
      if(id===full) {
        await admin.route('**/financialOperation',route=>route.abort(),{times:1})
        await confirmRefund.click()
        await dialog.getByText(/Do not transfer the money again/).waitFor()
        assert.deepEqual(await snapshot(id),original)
      }
      await confirmRefund.click()
    }
    await archived(name).waitFor()
    const after=await snapshot(id)
    assert.equal(after.request.status,'declined')
    assert.equal(after.ledger.totalPaidCents,0)
    assert.equal(after.request.email,details.email)
    assert.equal(after.entries.length,original.entries.length+Number(!!amount))
    if(amount) {
      const last=after.entries.find(e=>e.decline)
      assert.equal(last.amountCents,-100*amount)
      assert.equal(last.method,'Cash')
      assert.equal(last.reason,conflictReason)
      assert.equal(last.refundedOn,cmd.refundedOn)
      assert.equal(last.actorUid,'qCMUIllRSgRmTucv7Tlqz5PJ3gl2')
      assert.deepEqual(after.entries.filter(e=>!e.decline),original.entries)
      await assert.rejects(call(refund(id,String(amount))),/no longer active/)
    }
    await net.filter({hasText:/R/}).waitFor()
    assert.equal(Number((await net.innerText()).replace(/\D/g,'')),previous-100*amount)
  }
  await archived('Prior refund').click()
  const history=archive.locator('.booking-item').filter({hasText:'Prior refund'})
  await history.getByText('Advanced Payment Options').click()
  await history.getByText('Payment History').click()
  await history.getByText(/prior-admin/).waitFor()
  assert.equal(await history.locator('.payment-breakdown p').count(),3)
  await capture('history',history)
  await history.locator('.booking-invoice summary').click()
  await history.getByText(/No invoice was issued/).waitFor()
  assert.equal((await db.collection('issuedDocuments').get()).size,invoicesBefore)
  assert.deepEqual((await db.doc('bookings/'+bookingId).get()).data(),confirmedBefore)
  for(const n of [10,11]) assert.equal((await db.doc('publicAvailability/'+date(n)).get()).data().bookingId,bookingId)
  console.log('Refund & decline scenarios, history, dashboard, duplicate and conflict protections passed')
  await call({...stay,type:'cancel'})
  await admin.locator('.date-conflict').first().waitFor({state:'detached'})
  await checkDay(10,amber,false)
  await checkDay(11,amber,false)
  await row('Partial deposit').click()
  assert.ok(await panel.getByText(combined).isEnabled())
  assert.deepEqual(await snapshot(partial),before)
  assert.deepEqual(errors,[])
  console.log('Conflict race, blocked actions, ledger, edits, cancellation and both calendars passed')
} finally {
  await browser.close()
  await server.close()
}
