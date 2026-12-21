import assert from 'node:assert/strict'
import process from 'node:process'
import {randomUUID} from 'node:crypto'
import {createServer} from 'vite'
import {chromium} from 'playwright-core'
import {initializeApp} from 'firebase-admin/app'
import {getAuth} from 'firebase-admin/auth'
import {getFirestore} from 'firebase-admin/firestore'

if (process.env.GCLOUD_PROJECT !== 'demo-thewayhome' ||
  process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8081' ||
  process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9099') throw Error('Local emulators only')

const app = initializeApp({projectId:'demo-thewayhome'})
const password = randomUUID()
const email = 'reconciliation@example.test'
await getAuth(app).createUser({uid:'qCMUIllRSgRmTucv7Tlqz5PJ3gl2',email,password})
const db = getFirestore(app)
const record = db.collection('bookings').doc()
const night = db.doc('publicAvailability/2025-03-10')
await record.create({status:'confirmed',guestName:'Historical Guest',guests:2,
  checkIn:'2025-03-10',checkOut:'2025-03-11'})
await night.create({bookingId:record.id,status:'confirmed'})
const server = await createServer({mode:'finance',server:{host:'127.0.0.1',port:5190,strictPort:true}})
await server.listen()
const browser = await chromium.launch({channel:'chrome',headless:true})
const page = await browser.newPage({viewport:{width:375,height:900}})
page.setDefaultTimeout(15000)
const errors = []
page.on('pageerror',error=>errors.push(error.message))
page.on('dialog',dialog=>dialog.accept())
const panel = page.locator('.payments:visible')
const click = name => page.getByRole('button',{name,exact:true}).click()
const text = value => panel.getByText(value,{exact:true})
async function widths(element,state) {
  for (const width of [1440,375]) {
    await page.setViewportSize({width,height:900})
    assert.ok(await element.evaluate(el=>[el,...el.querySelectorAll('input,button,select,.bill-line')]
      .filter(node=>node.getClientRects().length).every(node=>node.getBoundingClientRect().right<=innerWidth+1 &&
      node.getBoundingClientRect().left>=0 && node.scrollWidth<=node.clientWidth+2)),state+' '+width)
    if (process.env.BILL_SCREENSHOTS) await element.screenshot({path:state+'-'+width+'.png'})
  }
}
async function recordRefund(amount,reference) {
  await text('Advanced Payment Options').click()
  await click('Record Refund')
  await click('Enter refund details')
  const dialog = page.getByRole('dialog',{name:'Record refund'})
  assert.equal(await dialog.getByLabel('Payment method').inputValue(),'EFT')
  await dialog.getByLabel('Refund amount').fill(amount)
  await dialog.getByLabel('Transaction reference').fill(reference)
  await click('Confirm')
  assert.ok(await dialog.isVisible())
  await dialog.getByLabel('Refund reason').fill('Returned to guest')
  await widths(dialog,reference)
  await click('Confirm')
  await dialog.waitFor({state:'hidden'})
  await text('Refund recorded.').waitFor()
}
try {
  await page.goto('http://127.0.0.1:5190/admin/index.html')
  await page.locator('#admin-email').fill(email)
  await page.locator('#admin-password').fill(password)
  await click('Sign In')
  await page.getByRole('button',{name:'Confirmed Reservations (1)'}).click()
  const row = page.locator('.booking-summary:visible').filter({hasText:'Historical Guest'})
  await row.getByText('Payment status unknown').waitFor()
  await row.click()
  await text('Advanced Payment Options').click()
  await text('Reconcile Payment Records').click()
  await panel.getByLabel('Original agreed price').fill('800')
  await panel.getByLabel('Required deposit if known').fill('400')
  await panel.getByLabel('Historical receipts').selectOption('payments')
  await click('Add historical payment')
  await panel.getByLabel('Amount received').first().fill('400')
  await panel.getByLabel('Payment date if known').first().fill('2025-02-01')
  await panel.getByLabel('Method if known').first().fill('EFT')
  await panel.getByLabel('Amount received').last().fill('200')
  await panel.getByLabel('Reconciliation notes').fill('Verified against receipts')
  await widths(panel,'reconciliation')
  await click('Confirm reconciliation')
  await row.getByText(/200.00 outstanding/).waitFor()
  await text('Advanced Payment Options').click()
  await click('Payment History')
  await panel.getByText(/Date unknown · Method unknown/).waitFor()
  await text('Advanced Payment Options').click()
  await recordRefund('150.25','partial')
  await row.getByText(/350.25 outstanding/).waitFor()
  await panel.locator('.payment-summary').getByText('R150.25').waitFor()
  await panel.locator('.payment-summary').getByText('R449.75').waitFor()
  assert.equal((await night.get()).data().bookingId,record.id)
  await widths(panel,'partial-refund')
  await click('Cancel reservation')
  const cancel = page.getByRole('dialog',{name:'Cancel Reservation'})
  await cancel.getByLabel('Refund option').selectOption('retain')
  await cancel.getByRole('button',{name:'Cancel Reservation'}).click()
  await page.getByText(/Reservation cancelled. Payments preserved/).waitFor()
  await page.getByText('Archived & Cancelled Reservations',{exact:true}).click()
  await row.getByText(/449.75 retained/).waitFor()
  await row.click()
  await panel.locator('.payment-summary').getByText('Net amount retained').waitFor()
  assert.equal(await text('Outstanding balance').count(),0)
  await recordRefund('449.75','remaining')
  await row.getByText(/0.00 retained/).waitFor()
  await panel.locator('.payment-summary').getByText('R0.00').waitFor()
  assert.equal(await text('Outstanding balance').count(),0)
  assert.equal(await text('Record Refund').count(),0)
  await widths(panel,'cancelled-refund')
  assert.equal((await night.get()).exists,false)
  assert.deepEqual(errors,[])
  console.log('Reconciliation and refund checks passed at 1440px and 375px')
} catch(error) {
  console.error((await page.locator('body').innerText()).slice(-900))
  throw error
} finally {
  await browser.close()
  await server.close()
}
