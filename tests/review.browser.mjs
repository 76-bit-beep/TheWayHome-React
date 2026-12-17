import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import process from 'node:process'
import {initializeApp} from 'firebase-admin/app'
import {getAuth} from 'firebase-admin/auth'
import {getFirestore} from 'firebase-admin/firestore'
import {chromium} from 'playwright-core'
import {createServer} from 'vite'

const projectId='demo-thewayhome'
assert.equal(process.env.GCLOUD_PROJECT,projectId)
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:18082')
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:19098')
const app=initializeApp({projectId})
const live=getFirestore(app)
const review=getFirestore(app,'owner-review')
const auth=getAuth(app)
const email='owner@example.test', password=randomUUID()
const uid='qCMUIllRSgRmTucv7Tlqz5PJ3gl2'
const secondUid='Nbzy0E5IpcaOlyX2W1deFSowOD93'
const secondEmail='second-owner@example.test'
await auth.createUser({uid,email,password})
await auth.createUser({uid:secondUid,email:secondEmail,password})
await auth.createUser({email:'other@example.test',password})
const token=async email=>{
  const response=await fetch('http://127.0.0.1:19098/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo',{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password,returnSecureToken:true})})
  assert.equal(response.status,200)
  return (await response.json()).idToken
}
const owner=await token(email), second=await token(secondEmail), other=await token('other@example.test')
const callable='http://127.0.0.1:15003/'+projectId+'/africa-south1/ownerreview'
const headers=key=>({'Content-Type':'application/json',...(key?{Authorization:'Bearer '+key}:{})})
async function call(key,type,fields={}) {
  const res=await fetch(callable,{method:'POST',headers:headers(key),body:JSON.stringify({data:{operationId:randomUUID(),type,...fields}})})
  return res.json()
}
const paths=['bookingRequests','bookings','publicAvailability','bookingAccounts','issuedDocuments','privateBusiness','invoices','invoiceCounters','emailQueue','seasonalPricing','pricingSettings']
for(const path of paths) await live.doc(path+'/default').create({sentinel:true})
for (const type of ['standard','business','manual','payment','refund','invoices','getPdf','retryEmail']) {
  assert.equal((await call(null,type)).error.status,'UNAUTHENTICATED')
  assert.equal((await call(other,type)).error.status,'PERMISSION_DENIED')
}
for (const key of [owner,second]) {
  assert.equal((await call(key,'business')).result.values.name,'The Way Home')
  assert.deepEqual((await call(key,'invoices')).result,[])
}
const base='http://127.0.0.1:18082/v1/projects/'+projectId+'/databases/owner-review/documents/'
for(const path of paths) {
  for(const key of [owner,second]){
    const write=await fetch(base+path+'/forged',{method:'PATCH',headers:headers(key),body:'{"fields":{}}'})
    assert.equal(write.status,403,'Direct owner write to '+path)
    if(['bookings','bookingRequests'].includes(path)) assert.equal((await fetch(base+path,{headers:headers(key)})).status,200)
  }
  const res=await fetch(base+path+'/forged',{method:'PATCH',headers:headers(null),body:'{"fields":{}}'})
  assert.equal(res.status,403,'Direct public write to '+path)
  if(!['publicAvailability','seasonalPricing','pricingSettings'].includes(path)){
    for(const key of [null,other])assert.equal((await fetch(base+path+'/default',{headers:headers(key)})).status,403,path)
    if(!['bookings','bookingRequests'].includes(path))
      assert.equal((await fetch(base+path+'/default',{headers:headers(owner)})).status,403,path)
  }
}
console.log('Authentication, owner UID and named database rules passed')

const server=await createServer({mode:'owner-review',server:{host:'127.0.0.1',port:5191,strictPort:true}})
await server.listen()
const browser=await chromium.launch({channel:'chrome',headless:true})
const origin='http://127.0.0.1:5191/'
const errors=[]
async function open(width) {
  const page=await browser.newPage({viewport:{width,height:900}})
  page.setDefaultTimeout(16000)
  page.on('pageerror',err=>errors.push(err.message))
  page.on('dialog',dialog=>dialog.accept())
  await page.route('**/*',route=>{
    const url=new URL(route.request().url())
    if(['chrome:','chrome-extension:'].includes(url.protocol) || url.hostname==='127.0.0.1')return route.continue()
    if(url.hostname!=='maps.google.com')errors.push(url.hostname)
    return route.abort()
  })
  await page.goto(origin,{waitUntil:'domcontentloaded'})
  return page
}
async function verifyLegend(page,selector,labels) {
  const legend=page.locator(selector)
  for(const width of [375,1440]) {
    await page.setViewportSize({width,height:900})
    await legend.scrollIntoViewIfNeeded()
    assert.deepEqual((await legend.locator(':scope > span').allInnerTexts()).map(s=>s.trim()),labels)
    const box=await legend.boundingBox()
    assert.ok(box && box.width>0 && box.height>0 && box.x>=0 && box.x+box.width<=width+1)
  }
}
const p=await open(1440)
const click=name=>p.getByRole('button',{name,exact:true}).click()
const panel=p.locator('.payments:visible')
async function payment(name,amount) {
  await click(name)
  const dialog=p.getByRole('dialog')
  assert.equal(await dialog.locator('[name=amount]').inputValue(),amount)
  await dialog.locator('[name=reference]').fill(randomUUID())
  await click('Confirm')
  await dialog.waitFor({state:'hidden'})
}
try {
  await verifyLegend(p,'.calendar-legend',['Available','Unavailable'])
  await p.getByText('Admin Login',{exact:true}).click()
  await p.locator('#admin-email').fill('other@example.test')
  await p.locator('#admin-password').fill(password)
  await click('Sign In')
  await p.getByText('Administrator access required.').waitFor()
  assert.equal(await p.getByText('Advanced Options',{exact:true}).count(),0)
  await p.locator('#admin-email').fill(email)
  await p.locator('#admin-password').fill(password)
  await click('Sign In')
  await click('Availability Calendar')
  await verifyLegend(p,'[aria-label="Calendar legend"]',['Available','Confirmed','Pending'])
  assert.equal(await p.locator('#admin-availability-calendar [aria-current=date]').evaluate(el=>getComputedStyle(el).borderTopColor),'rgb(37, 99, 235)')
  await click('Availability Calendar')
  console.log('Both calendar legends passed at 375 and 1440 pixels')
  await click('+ Add Manual Reservation')
  await p.getByText(/No standard rate saved/).waitFor()
  assert.ok(await p.getByRole('button',{name:'Save pending request'}).isDisabled())
  await click('Close Manual Reservation')
  await p.getByText('Advanced Options',{exact:true}).click()
  await click('Price Management')
  await p.getByRole('button',{name:/Standard Pricing/}).click()
  await p.getByLabel('Nightly rate (R)').first().fill('400')
  await click('Save Standard Pricing')
  await p.getByText('Default pricing saved successfully.').waitFor()
  await click('Business Settings')
  await click('Business Information')
  await p.getByLabel('Business name').fill('Review Cottage')
  await click('Banking Details')
  const business=p.locator('.business-settings')
  assert.equal(await business.getByLabel('Bank name').inputValue(),'')
  for(const [label,value] of Object.entries({'Bank name':'Fictional Test Bank','Account holder':'QA SAMPLE ONLY',
    'Account number':'0000000000','Account type':'TEST ONLY','Branch code':'000000'}))
    await business.getByLabel(label).fill(value)
  await click('Booking and Invoice Preferences')
  assert.equal(await business.getByLabel('Default required deposit').inputValue(),'50.00')
  assert.equal(await business.getByLabel('Balance due days').inputValue(),'7')
  assert.equal(await business.getByLabel('Invoice prefix').inputValue(),'TWH')
  await click('Save business settings')
  await p.getByText('Business settings saved.').waitFor()
  const guest=await open(375)
  await guest.getByText(/Standard rate R400.00/).waitFor()
  await guest.locator('.booking-button').click()
  const modal=guest.getByRole('dialog')
  await modal.getByLabel('Next month').click()
  const days=modal.locator('.booking-date:enabled')
  await days.nth(1).click()
  await days.nth(4).click()
  await guest.locator('#booking-guest-count').selectOption('2')
  await guest.locator('#booking-name').fill('Review Guest')
  await guest.locator('#booking-email').fill('guest@example.test')
  await guest.locator('#booking-phone').fill('0123456789')
  await guest.getByText('Preview Booking Request').click()
  await guest.getByText('Submit Booking Request').click()
  await guest.getByText('Test booking request submitted').waitFor()
  await guest.getByText(/Go Back to Homepage/).click()
  await guest.locator('.booking-button').click()
  await modal.getByLabel('Next month').click()
  const row=p.locator('.booking-summary:visible').filter({hasText:'Review Guest'})
  await row.click()
  await click('Save agreed price')
  await payment('Deposit Received – Confirm Booking','1200.00')
  await row.getByText(/Deposit paid/).waitFor()
  assert.equal((await review.collection('publicAvailability').get()).size,3)
  await modal.locator('.booking-date.booked:disabled').nth(2).waitFor()
  assert.equal(await modal.locator('.booking-date.booked:disabled').count(),3)
  const editor = p.getByRole('form',{name:'Edit Booking'})
  await click('Edit Booking')
  await editor.getByLabel('Booking notes').fill('Discard this draft')
  await editor.getByRole('button',{name:'Cancel',exact:true}).click()
  for (const width of [1440,375]) {
    await p.setViewportSize({width,height:900})
    await click('Edit Booking')
    assert.ok(await editor.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
    assert.ok(await editor.getByRole('button',{name:'Save Changes'}).isVisible())
    assert.notEqual(await editor.getByLabel('Booking notes').inputValue(),'Discard this draft')
    await editor.getByLabel('Booking notes').fill('Edited at '+width)
    await editor.getByLabel('Telephone number').fill('0123456780')
    await editor.getByLabel('Number of guests').fill('3')
    await editor.getByLabel('Agreed accommodation').fill(width===375?'2400':'2600')
    await editor.getByLabel('Deposit requirement').fill(width===375?'50':'40')
    await editor.getByLabel('Reason for financial change').fill('Approved revision')
    const balance=editor.locator('.bill-due').last()
    assert.ok((await balance.innerText()).includes(width===375?'R1,200.00':'R1,400.00'))
    await editor.getByRole('button',{name:'Save Changes'}).click()
    await editor.waitFor({state:'hidden'})
    await panel.getByText('Booking changes saved.').waitFor()
    const saved=(await review.collection('bookings').get()).docs[0].data()
    assert.equal(saved.notes,'Edited at '+width)
    assert.equal(saved.agreedTotal,width===375?2400:2600)
    assert.equal(saved.status,'confirmed')
    assert.equal((await review.collection('emailQueue').get()).size,1)
  }
  await p.setViewportSize({width:1440,height:900})
  console.log('Confirmed booking editor passed at 1440 and 375 pixels')
  await payment('Full Payment Received','1200.00')
  await row.getByText('Full payment received').waitFor()
  await p.locator('.invoices > summary').click()
  await p.locator('.invoices').getByRole('button',{name:/TEST-TWH-/}).click()
  await p.locator('.invoices').getByText(/Latest document.*Final paid invoice/).waitFor()
  const download=p.waitForEvent('download')
  await p.getByText('Download PDF').first().click()
  assert.match((await download).suggestedFilename(),/^TEST-TWH-.*-v4.pdf$/)
  await p.getByText('View PDF').first().click()
  await p.locator('.invoices iframe').waitFor()
  const issued=await review.collection('issuedDocuments').get()
  assert.equal(issued.size,4)
  for(const doc of issued.docs) {
    assert.equal(doc.data().ownerReview,true)
    assert.equal(doc.data().actorUid,uid)
    const event=await review.doc('emailQueue/'+doc.data().delivery.eventId).get()
    if(doc.data().stage==='adjustment') {
      assert.equal(event.exists,false)
      continue
    }
    const capture=await event.ref.collection('attempts').doc(event.data().attempt).collection('capture').doc('0').get()
    const mime=capture.data().bytes.toString()
    assert.ok(mime.includes('text/html') && mime.includes('text/plain'))
    const bytes=(await doc.ref.collection('parts').doc('0').get()).data().bytes
    assert.ok(mime.replace(/\s/g,'').includes(bytes.toString('base64')))
    assert.equal(doc.data().business.name,'Review Cottage')
    assert.equal(doc.data().business.bank,'Fictional Test Bank')
    assert.equal(Date.parse(doc.data().checkIn)-Date.parse(doc.data().deadline),7*86400000)
    assert.match(doc.data().reference,/^TEST-TWH-/)
    assert.equal((await doc.ref.collection('parts').doc('0').get()).data().bytes.toString('ascii',0,4),'%PDF')
  }
  assert.deepEqual((await review.collection('emailQueue').get()).docs.map(d=>d.data().state),['captured','captured'])
  await panel.getByText('Advanced Payment Options').click()
  await click('Record Refund')
  await click('Enter refund details')
  const dialog=p.getByRole('dialog')
  await dialog.getByLabel('Refund amount').fill('100')
  await dialog.getByLabel('Transaction reference').fill('refund')
  await dialog.getByLabel('Refund reason').fill('Owner review')
  await click('Confirm')
  await panel.getByText('Refund recorded.').waitFor()
  await click('Cancel reservation')
  await row.waitFor({state:'hidden'})
  await modal.locator('.booking-date.booked').first().waitFor({state:'hidden'})
  assert.equal(await days.nth(1).isEnabled(),true)
  await guest.close()
  assert.equal((await review.collection('publicAvailability').get()).size,0)
  const mobile=await open(375)
  await mobile.getByText('Admin Login',{exact:true}).click()
  await mobile.locator('#admin-email').fill(secondEmail)
  await mobile.locator('#admin-password').fill(password)
  const press=name=>mobile.getByRole('button',{name,exact:true}).click()
  await press('Sign In')
  await press('+ Add Manual Reservation')
  await mobile.locator('[name=guestName]').fill('Manual Review')
  const calendar=mobile.locator('.booking-calendar:visible')
  await calendar.getByLabel('Next month').click()
  await calendar.locator('.booking-date').nth(1).click()
  await calendar.locator('.booking-date').nth(4).click()
  const summary=mobile.locator('.billing-section:visible')
  await summary.getByText('R2,400.00',{exact:true}).first().waitFor()
  await summary.getByText('Required deposit (50%)').waitFor()
  await summary.getByText('Balance after deposit').waitFor()
  await press('Save pending request')
  const manual=mobile.locator('.booking-summary:visible').filter({hasText:'Manual Review'})
  await manual.waitFor()
  await manual.click()
  await press('Full Payment Received – Confirm Booking')
  await mobile.locator('dialog [name=reference]').fill('manual-upfront')
  await press('Confirm')
  await manual.getByText('Full payment received').waitFor()
  const booking=(await review.collection('bookings').where('guestName','==','Manual Review').get()).docs[0].data()
  assert.equal(booking.confirmedBy,secondUid)
  const account=review.collection('bookingAccounts').doc(booking.accountId)
  assert.equal((await account.collection('payments').get()).docs[0].data().actorUid,secondUid)
  assert.match((await account.get()).data().reference,/-0002$/)
  await press('Cancel reservation')
  await manual.waitFor({state:'hidden'})
  await mobile.close()
  assert.equal((await review.collection('publicAvailability').get()).size,0)
  for(const path of ['bookingRequests','bookings'])for(const doc of (await review.collection(path).get()).docs)
    assert.equal(doc.data().ownerReview,true)
  for(const path of paths)assert.deepEqual((await live.collection(path).get()).docs.map(d=>d.data()),[{sentinel:true}],path)
  assert.deepEqual(errors,[])
  console.log('Customer, admin, deposits, settlement, PDF, capture, refund, cancellation, manual and isolation passed')
} catch(error) {
  console.error((await p.locator('body').innerText()).slice(-900))
  throw error
} finally {
  await browser.close()
  await server.close()
}
