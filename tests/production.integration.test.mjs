import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {initializeTestEnvironment,assertFails} from '@firebase/rules-unit-testing'
import {getDoc,getDocs,doc,collection,setDoc,deleteDoc,updateDoc,writeBatch} from 'firebase/firestore'
import {financeTarget} from '../src/utils/financeTarget.js'
import {inventory} from '../scripts/financeInventory.mjs'

const json = file => JSON.parse(readFileSync(file,'utf8'))
const fixture = json('tests/finance-history.fixture.json')

test('Build routing requires explicit production opt-in and isolates review and emulators',()=>{
  const prod = {MODE:'production',PROD:true,DEV:false,VITE_PRODUCTION_FINANCE:'true'}
  for (const value of [undefined,false,true,'1','TRUE','false']) {
    assert.equal(financeTarget({...prod,VITE_PRODUCTION_FINANCE:value}),null)
  }
  for (const MODE of ['production','live']) assert.deepEqual(financeTarget({...prod,MODE}),{
    project:'thewayhome-f20bd',region:'africa-south1',callable:'productionfinance',emulatorPort:null
  })
  assert.equal(financeTarget({...prod,MODE:'preview'}),null)
  assert.equal(financeTarget({...prod,MODE:'owner-review'}).callable,'ownerreview')
  const dev = {...prod,DEV:true,PROD:false}
  assert.equal(financeTarget(dev),null)
  assert.equal(financeTarget({...dev,MODE:'owner-review'}).emulatorPort,15003)
  assert.equal(financeTarget({...dev,MODE:'finance'}).emulatorPort,5002)
})

test('Offline migration plan preserves historical records, quotes and unknown payments',()=>{
  const copy = structuredClone(fixture)
  const report = inventory(copy,true)
  assert.deepEqual(copy,fixture)
  assert.deepEqual(report.issues,[])
  assert.deepEqual(report.plan.slice(0,2).map(row=>[row.paymentStatus,row.agreedTotalCents]),
    [['unknown',10050],['unknown',null]])
  assert.equal(report.plan[2].path,'bookingRequests/pending')
  assert.equal(report.plan[3].vat.enabled,false)
  assert.equal(inventory(copy).plan,undefined)
  copy.publicAvailability = {}
  copy.bookings.old.accountId = 'missing'
  delete copy.bookingRequests.pending.quotedTotal
  assert.equal(inventory(copy).issues.length,3)
  assert.throws(()=>inventory({}))
})

test('Default production rules deny stale clients, including authorized owners',async t=>{
  const rules = json('firebase.json').firestore.rules
  assert.equal(rules,'firestore.production.rules')
  const env = await initializeTestEnvironment({projectId:'demo-thewayhome',firestore:{
    host:'127.0.0.1',port:8081,rules:readFileSync(rules,'utf8')
  }})
  t.after(()=>env.cleanup())
  await env.clearFirestore()
  await env.withSecurityRulesDisabled(async context=>{
    const db = context.firestore()
    for (const [name,rows] of Object.entries(fixture)) {
      for (const [id,row] of Object.entries(rows)) await setDoc(doc(db,name,id),row)
    }
  })
  const password = {firebase:{sign_in_provider:'password'}}
  const owners = ['qCMUIllRSgRmTucv7Tlqz5PJ3gl2','Nbzy0E5IpcaOlyX2W1deFSowOD93']
  const guest = env.unauthenticatedContext().firestore()
  for (const db of [guest,env.authenticatedContext('other',password).firestore(),
    env.authenticatedContext(owners[0],{firebase:{sign_in_provider:'anonymous'}}).firestore()]) {
    await assertFails(getDoc(doc(db,'bookings/old')))
    await assertFails(getDocs(collection(db,'bookingRequests')))
    await assertFails(setDoc(doc(db,'bookingRequests/new'),fixture.bookingRequests.pending))
  }
  await getDoc(doc(guest,'pricingSettings/default'))
  await getDocs(collection(guest,'publicAvailability'))
  await getDocs(collection(guest,'seasonalPricing'))
  for (const uid of owners) {
    const db = env.authenticatedContext(uid,password).firestore()
    await getDocs(collection(db,'bookings'))
    await getDocs(collection(db,'bookingRequests'))
    const batch = writeBatch(db)
    batch.update(doc(db,'bookingRequests/pending'),{status:'accepted',bookingId:'new'})
    batch.set(doc(db,'bookings/new'),fixture.bookings.old)
    batch.set(doc(db,'publicAvailability/2027-01-01'),{bookingId:'new',status:'confirmed'})
    await assertFails(batch.commit())
    for (const path of ['bookings/old','bookingRequests/pending','publicAvailability/2025-01-01',
      'pricingSettings/default','seasonalPricing/new']) {
      await assertFails(setDoc(doc(db,path),{status:'confirmed'}))
      await assertFails(updateDoc(doc(db,path),{status:'cancelled'}))
      await assertFails(deleteDoc(doc(db,path)))
    }
    for (const path of ['bookingAccounts/a','bookingAccounts/a/payments/b','financialOperations/a',
      'invoices/a','invoiceCounters/a','documentJobs/a','issuedDocuments/a','emailQueue/a',
      'pricingHistory/a','privateBusiness/vat','privateBusiness/settings']) {
      await assertFails(getDoc(doc(db,path)))
      await assertFails(setDoc(doc(db,path),{value:1}))
    }
  }
})
