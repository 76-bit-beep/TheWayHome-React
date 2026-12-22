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
const email = 'conflicts@example.test'
await getAuth(app).createUser({uid:'qCMUIllRSgRmTucv7Tlqz5PJ3gl2',email,password})
const db = getFirestore(app)

const url='http://127.0.0.1:5190'
const server=await createServer({mode:'finance',server:{host:'127.0.0.1',port:5190,strictPort:true}})
await server.listen()
const browser=await chromium.launch({channel:'chrome',headless:true})
const admin=await browser.newPage({viewport:{width:768,height:1024}})
const customer=await browser.newPage()
let allowRemoval=false
const prompts=[]
admin.on('dialog',d=>{
  prompts.push(d.message())
  return allowRemoval?d.accept():d.dismiss()
})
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

const warning='Dates no longer available'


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
const amber='rgb(253, 230, 138)', green='rgb(220, 252, 231)'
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
  const id=await pending('Closure Guest',10,12,'400')
  const confirm=()=>call({source:'bookingRequests',sourceId:id,type:'confirm',complimentary:false})
  const create=(a,b)=>call({type:'dateBlock',action:'create',checkIn:date(a),checkOut:date(b),reason:''})
  const lock=async n=>(await db.doc('publicAvailability/'+date(n)).get()).data()
  const counts=()=>Promise.all(['bookings','bookingRequests','bookingAccounts','financialOperations','documentJobs','invoices']
    .map(async name=>(await db.collection(name).get()).size))
  await admin.locator('.pending-section h2 button').click()
  await row('Closure Guest').waitFor()
  const baseline=await counts()
  const overview=admin.locator('.overview')
  await overview.getByText(/R400/).first().waitFor()
  const stats=await overview.innerText()
  await customer.goto(url)
  await customer.locator('.booking-button').click()
  await customer.getByRole('dialog').getByLabel('Next month').click()
  const toolbar=admin.locator('.booking-toolbar')
  const open=toolbar.getByRole('button',{name:'Block Dates',exact:true})
  const unblock=toolbar.getByRole('button',{name:'Unblock Dates',exact:true})
  assert.ok(await unblock.isDisabled())
  const dialog=admin.getByRole('dialog')
  for(const width of [1440,320,375]){
    await admin.setViewportSize({width,height:840})
    const a=await open.boundingBox(),b=await admin.locator('#add-manual').boundingBox()
    const u=await unblock.boundingBox()
    assert.ok(a.x+a.width<=u.x && Math.abs(a.y-u.y)<6 && u.x+u.width<=width)
    assert.ok((u.x+u.width<=b.x || b.y>=u.y+u.height) && b.x+b.width<=width)
    assert.ok(await toolbar.locator('button').evaluateAll(nodes=>nodes.every(el=>el.offsetHeight>=44 && el.scrollWidth<=el.clientWidth)))
    await open.click()
    assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth && el.getBoundingClientRect().right<=innerWidth))
    if(width!==375)await dialog.getByText('Cancel').click()
  }
  await dialog.getByLabel('From date').fill(date(10))
  await dialog.getByLabel('Until date').fill(date(12))
  await dialog.getByLabel('Reason').fill('Private maintenance')
  await dialog.getByText('2 nights blocked').waitFor()
  await dialog.getByRole('button',{name:'Block Dates'}).click()
  await row('Closure Guest').getByText(warning).waitFor()
  await checkDay(10,'rgb(174, 184, 196)',true)
  await checkDay(12,green,false)
  const original=await lock(10)
  assert.equal(original.reason,undefined)
  await assert.rejects(confirm(),/available/)
  await assert.rejects(create(11,14),/overlap/)
  const edit=calendar.getByText('View / Edit Block')
  await edit.click()
  await admin.waitForFunction(()=>document.querySelector('.date-block textarea')?.value==='Private maintenance')
  await dialog.getByLabel('From date').fill(date(11))
  await dialog.getByText('Save Changes').click()
  await dialog.waitFor({state:'hidden'})
  await checkDay(10,amber,false)
  await assert.rejects(call({type:'dateBlock',action:'remove',id:original.blockId,revision:original.revision}),/changed/)
  await create(12,13)
  const adjacent=await lock(12)
  const target=await lock(11)
  await checkDay(12,'rgb(174, 184, 196)',true)
  await unblock.click()
  const picker=dialog.getByLabel('Blocked date range')
  const remove=dialog.getByRole('button',{name:'Remove Block'})
  assert.equal(await picker.inputValue(),'')
  assert.equal(await remove.count(),0)
  assert.equal(await dialog.getByText('Save Changes').count(),0)
  await picker.selectOption({label:date(12)+' to '+date(13)})
  await dialog.getByText('Cancel').click()
  assert.deepEqual(prompts,[])
  await unblock.click()
  await picker.selectOption({label:date(11)+' to '+date(12)})
  assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth && el.getBoundingClientRect().right<=innerWidth))
  await remove.click()
  assert.equal(prompts.length,1)
  assert.ok(prompts[0].includes(date(11)) && prompts[0].includes(date(12)))
  assert.deepEqual(await lock(11),target)
  allowRemoval=true
  await remove.click()
  await dialog.waitFor({state:'hidden'})
  assert.equal(prompts.length,2)
  assert.equal(await lock(11),undefined)
  assert.deepEqual(await lock(12),adjacent)
  await checkDay(12,'rgb(174, 184, 196)',true)
  await row('Closure Guest').getByText(warning).waitFor({state:'detached'})
  await checkDay(11,amber,false)
  assert.equal((await lock(12)).status,'blocked')
  assert.deepEqual(await counts(),baseline)
  assert.equal(await overview.innerText(),stats)
  const race=await Promise.allSettled([confirm(),create(10,12)])
  assert.equal(race.filter(r=>r.status==='fulfilled').length,1)
  if(race[1].status==='fulfilled'){
    const owner=await lock(10)
    await call({type:'dateBlock',action:'remove',id:owner.blockId,revision:owner.revision})
    await confirm()
  }
  await assert.rejects(create(9,11),/overlap/)
  assert.equal((await lock(10)).status,'confirmed')
  assert.equal(await lock(9),undefined)
  assert.deepEqual(errors,[])
  console.log('Blocks, both calendars, ownership, race, financial isolation and responsive layout passed')
} catch(error){
  console.error((await admin.locator('body').innerText()).slice(-600))
  throw error
} finally {
  await browser.close()
  await server.close()
}
