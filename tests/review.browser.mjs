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
await auth.createUser({uid,email,password})
await auth.createUser({email:'other@example.test',password})
const token=async email=>{
  const response=await fetch('http://127.0.0.1:19098/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo',{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password,returnSecureToken:true})})
  assert.equal(response.status,200)
  return (await response.json()).idToken
}
const owner=await token(email), other=await token('other@example.test')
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
assert.equal((await call(owner,'business')).result.values.name,'The Way Home')
const base='http://127.0.0.1:18082/v1/projects/'+projectId+'/databases/owner-review/documents/'
for(const path of paths) {
  const res=await fetch(base+path+'/forged',{method:'PATCH',headers:headers(owner),body:'{"fields":{}}'})
  assert.equal(res.status,403,'Direct owner write to '+path)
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
  await p.getByText('Admin Login',{exact:true}).click()
  await p.locator('#admin-email').fill(email)
  await p.locator('#admin-password').fill(password)
  await click('Sign In')
  await p.getByText('Advanced Options',{exact:true}).click()
  await click('Price Management')
  await p.getByRole('button',{name:/Standard Pricing/}).click()
  await p.getByLabel('Nightly rate (R)').first().fill('400')
  await click('Save Standard Pricing')
  await p.getByText('Default pricing saved successfully.').waitFor()
  await click('Business Settings')
  await click('Business Information')
  await p.getByLabel('Business name').fill('Review Cottage')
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
  await guest.close()
  const row=p.locator('.booking-summary:visible').filter({hasText:'Review Guest'})
  await row.click()
  await click('Save agreed price')
  await payment('Deposit Received – Confirm Booking','1200.00')
  await row.getByText(/Deposit paid/).waitFor()
  assert.equal((await review.collection('publicAvailability').get()).size,3)
  await payment('Full Payment Received','1200.00')
  await row.getByText('Full payment received').waitFor()
  await p.locator('.invoices > summary').click()
  await p.locator('.invoices').getByRole('button',{name:/TEST-TWH-/}).click()
  await p.locator('.invoices').getByText(/Paid statement/).waitFor()
  await p.getByText('View PDF').last().click()
  await p.locator('.invoices iframe').waitFor()
  const issued=await review.collection('issuedDocuments').get()
  assert.equal(issued.size,2)
  for(const doc of issued.docs) {
    assert.equal(doc.data().ownerReview,true)
    assert.equal(doc.data().business.name,'Review Cottage')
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
  assert.equal((await review.collection('publicAvailability').get()).size,0)
  await click('+ Add Manual Reservation')
  await p.locator('[name=guestName]').fill('Manual Review')
  await p.locator('[name=checkIn]').fill('2035-09-10')
  await p.locator('[name=checkOut]').fill('2035-09-13')
  await click('Save pending request')
  await p.locator('.booking-summary:visible').filter({hasText:'Manual Review'}).waitFor()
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
