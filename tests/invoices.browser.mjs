import assert from 'node:assert/strict'
import process from 'node:process'
import {randomUUID} from 'node:crypto'
import {createServer} from 'vite'
import {chromium} from 'playwright-core'
import {createRequire} from 'node:module'
const backend=createRequire(new URL('../functions/package.json',import.meta.url))
const {initializeApp}=backend('firebase-admin/app')
const {getAuth}=backend('firebase-admin/auth')
const {getFirestore}=backend('firebase-admin/firestore')

if (process.env.GCLOUD_PROJECT !== 'demo-thewayhome' ||
  process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8081' ||
  process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9099') throw Error('Local emulators only')

const app = initializeApp({projectId:'demo-thewayhome'})
const password = randomUUID()
const email = 'reconciliation@example.test'
await getAuth(app).createUser({uid:'qCMUIllRSgRmTucv7Tlqz5PJ3gl2',email,password})
const db = getFirestore(app)
import {execute} from '../functions/store.js'
import {generate} from '../functions/documents.js'
import {changePricing} from '../functions/pricingStore.js'
const actor='qCMUIllRSgRmTucv7Tlqz5PJ3gl2'
const {version}=await changePricing(db,{type:'standard',version:null,rate:400,operationId:randomUUID()},actor)
const id=randomUUID()
const request={source:'bookingRequests',sourceId:id}
await execute(db,{...request,type:'manual',operationId:id,version,guestName:'Sample Guest',email:'guest@example.test',
  phone:'',notes:'',guests:2,checkIn:'2035-05-01',checkOut:'2035-05-04',agreedTotal:2400,originalQuotedTotal:2400,
  complimentary:false,unit:'percentage',value:5000,zeroApproved:false,reason:''},actor)
const pay={type:'payment',method:'EFT',amount:'1200',receivedOn:'2026-01-01'}
const deposit=randomUUID()
const {bookingId}=await execute(db,{...request,...pay,operationId:deposit,reference:'Sample deposit',confirmBooking:true,shortcut:'deposit'},actor)
await generate(db,deposit)
const final=randomUUID()
const server = await createServer({mode:'finance',server:{host:'127.0.0.1',port:5190,strictPort:true}})
await server.listen()
const browser = await chromium.launch({channel:'chrome',headless:true})
const page = await browser.newPage({viewport:{width:375,height:900}})
page.setDefaultTimeout(15000)
const errors = []
page.on('pageerror',error=>errors.push(error.message))
page.on('dialog',dialog=>dialog.accept())
const click = name => page.getByRole('button',{name,exact:true}).click()
async function widths(element,state) {
  for (const width of [1440,375]) {
    await page.setViewportSize({width,height:900})
    assert.ok(await element.evaluate(el=>[el,...el.querySelectorAll('input,button,select,.bill-line')]
      .filter(node=>node.getClientRects().length).every(node=>node.getBoundingClientRect().right<=innerWidth+1 &&
      node.getBoundingClientRect().left>=0 && node.scrollWidth<=node.clientWidth+2)),state+' '+width)
    if (process.env.BILL_SCREENSHOTS) await element.screenshot({path:state+'-'+width+'.png'})
  }
}
try {
  await page.goto('http://127.0.0.1:5190/admin/index.html')
  await page.locator('#admin-email').fill(email)
  await page.locator('#admin-password').fill(password)
  await click('Sign In')
  await page.getByText('Advanced Options',{exact:true}).click()
  await click('Business Settings')
  const business=page.locator('.business-settings')
  await click('Business Information')
  const contact={name:'Sample Lodge',address:'1 Example Lane',email:'office@example.test',
    phone:'+27 22 000 0000',mobile:'+27 72 000 0000',website:'https://example.test/'}
  for(const [label,value] of Object.entries({'Business name':contact.name,Address:contact.address,Email:contact.email,
    Telephone:contact.phone,'Mobile / WhatsApp':contact.mobile,Website:contact.website}))
    await business.getByLabel(label,{exact:true}).fill(value)
  await click('Banking Details')
  assert.equal(await business.getByLabel('Bank name').inputValue(),'')
  await business.getByLabel('Bank name').fill('Example Bank')
  await business.getByLabel('Account number').fill('0000012345')
  await business.getByLabel('Payment instructions').fill('Use your invoice reference.')
  await widths(business,'bank')
  await click('Booking and Invoice Preferences')
  await business.getByLabel('Default required deposit').fill('35')
  await click('Save business settings')
  await business.getByText('Business settings saved.').waitFor()
  await widths(business,'preferences')
  await click('Business Information')
  assert.equal(await business.getByLabel('Business name').inputValue(),'Sample Lodge')
  const invoices=page.locator('.invoices')
  await invoices.locator('summary').click()
  await invoices.getByLabel('Search invoices').fill('Guest')
  await invoices.getByRole('button',{name:/TWH-/}).click()
  await invoices.getByText(/Deposit confirmation/).first().waitFor()
  // Force the booking listener to read the committed ledger before the PDF is rendered.
  await execute(db,{source:'bookings',sourceId:bookingId,...pay,operationId:final,reference:'Sample balance'},actor)
  await invoices.getByText(/Outstanding R0.00/).waitFor()
  await invoices.getByText(/Pending/).waitFor()
  const issued=async id=>(await db.doc('documentJobs/'+id).get()).data().business
  assert.equal((await issued(deposit)).instructions,'')
  const updated=await issued(final)
  for(const [key,value] of Object.entries({...contact,bank:'Example Bank',number:'0000012345',holder:'',branch:'',
    accountType:'',instructions:'Use your invoice reference.'})) assert.equal(updated[key],value)
  const pricing=(await db.doc('pricingSettings/default').get()).data()
  for(const key of ['bank','number','instructions']) assert.equal(pricing[key],undefined)
  await generate(db,final)
  await invoices.locator('.invoice-version').filter({hasText:'v2'}).getByText(/Ready/).waitFor({timeout:8000})
  await invoices.getByText(/Latest document.*Final paid invoice/).waitFor()
  const emails=invoices.locator('.invoice-email')
  await emails.first().getByText(/Captured locally/).first().waitFor()
  await emails.first().getByText(/Business BCC/).waitFor()
  await emails.first().locator('summary').click()
  await widths(invoices,'email-controls')
  await emails.first().getByLabel('Reason for resend').fill('Owner requested another copy')
  await click('Resend email')
  await emails.first().locator('details:not([open])').waitFor()
  await emails.first().locator('summary').click()
  await emails.first().getByText(/Owner requested another copy/).waitFor()
  await widths(invoices,'email-history')
  await invoices.getByText('View PDF').first().click()
  await invoices.locator('iframe').waitFor()
  await invoices.getByText('Close PDF').click()
  const download=page.waitForEvent('download')
  await invoices.getByText('Download PDF').first().click()
  assert.match((await download).suggestedFilename(),/-v2.pdf$/)
  assert.deepEqual(errors,[])
  console.log('Invoice and business checks passed at 375px and 1440px')
} catch(error) {
  console.error((await page.locator('body').innerText()).slice(-900))
  throw error
} finally {
  await browser.close()
  await server.close()
}
