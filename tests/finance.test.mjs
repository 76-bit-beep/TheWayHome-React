import {terms, quotation} from '../functions/pricing.js'
import {paymentHistory} from '../src/utils/paymentHistory.js'
import {requirement, remainingDeposit, position} from '../functions/deposit.js'
import {Buffer} from 'node:buffer'
import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {initializeTestEnvironment, assertFails} from '@firebase/rules-unit-testing'
import {doc, getDoc, setDoc, deleteDoc, getDocs, collection, serverTimestamp, updateDoc} from 'firebase/firestore'
import {authorize} from '../functions/index.js'
import {agreedCents, cents, summarize, validate, post} from '../functions/ledger.js'

const uid = 'qCMUIllRSgRmTucv7Tlqz5PJ3gl2'
const projectId = 'demo-thewayhome'
const target = {source: 'bookingRequests', sourceId: 'pending'}
const open = {...target, operationId: randomUUID(), type: 'open', agreedTotal: 1}
const payment = amount => ({...target, operationId: randomUUID(), type: 'payment',
  amount, reference: randomUUID(), method: 'cash', receivedOn: '2026-01-01'})

test('Exact cents, agreed prices and input boundaries', () => {
  assert.equal(cents('0.10') + cents('0.2'), 30)
  assert.equal(cents('15000000.00'), 1500000000)
  for (const bad of [0.1, null, '', '0', '-1', '1e2', '1.001', ' 1', '15000000.01']) {
    assert.throws(() => cents(bad))
  }
  for (const bad of [undefined, -1, 0.1, 15000001]) assert.throws(() => agreedCents(bad))
  assert.equal(summarize(0, 0, 0).paymentStatus, 'complimentary')
  assert.throws(() => validate({...open, paymentStatus: 'paid'}))
  assert.throws(() => validate({...payment('1'), receivedOn: '2026-02-30'}))
  assert.throws(() => validate({...open, operationId: '../forged'}))
})

test('Runtime guard fails closed outside local demo environment', () => {
  const local = {FUNCTIONS_EMULATOR: 'true', GCLOUD_PROJECT: projectId,
    FIRESTORE_EMULATOR_HOST: '127.0.0.1:8081'}
  authorize({uid}, local)
  for (const key of Object.keys(local)) assert.throws(() => authorize({uid}, {...local, [key]: ''}))
  assert.throws(() => authorize({uid: 'other'}, local))
  assert.throws(() => authorize(null, local))
})

// Unsigned tokens are accepted only by the local Functions emulator.
async function call(data, actor = uid) {
  const headers = {'Content-Type': 'application/json'}
  if (actor) {
    const payload = {sub: actor, user_id: actor, aud: projectId,
      iss: 'https://securetoken.google.com/' + projectId, iat: 1, exp: 4102444800}
    const encode = obj => Buffer.from(JSON.stringify(obj)).toString('base64url')
    headers.Authorization = 'Bearer ' + encode({alg: 'none', typ: 'JWT'}) + '.' + encode(payload) + '.'
  }
  const response = await fetch('http://127.0.0.1:5002/demo-thewayhome/us-central1/financialOperation',
    {method: 'POST', headers, body: JSON.stringify({data})})
  const body = await response.json()
  if (body.error) throw new Error(body.error.status + ' ' + body.error.message)
  return body.result
}

test('Callable ledger and Firestore restrictions', async t => {
  const env = await initializeTestEnvironment({projectId, firestore: {
    host: '127.0.0.1', port: 8081, rules: readFileSync('firestore.finance.rules', 'utf8')
  }})
  t.after(() => env.cleanup())
  await env.clearFirestore()
  const path = 'bookingAccounts/bookingRequests_pending'
  await env.withSecurityRulesDisabled(async context => {
    const db = context.firestore()
    await setDoc(doc(db, 'bookingRequests/pending'), {status: 'pending', quotedTotal: 50,checkIn:'2028-01-01',checkOut:'2028-01-02'})
    await setDoc(doc(db, 'bookings/legacy'), {status: 'confirmed', source: 'manual'})
    await setDoc(doc(db, 'bookings/free'), {status: 'confirmed', source: 'manual', currency: 'ZAR', agreedTotal: 0})
  })
  await assert.rejects(call(open, null), /UNAUTHENTICATED/)
  await assert.rejects(call(open, 'stranger'), /PERMISSION_DENIED/)
  await assert.rejects(call({...open, totalPaidCents: 100}), /INVALID_ARGUMENT/)
  await assert.rejects(call({...open, source: 'bookings', sourceId: 'legacy'}), /FAILED_PRECONDITION/)
  const free = {...open, source: 'bookings', sourceId: 'free', operationId: randomUUID()}
  await assert.rejects(call(free), /FAILED_PRECONDITION/)
  assert.equal((await call({...free, agreedTotal: 0})).paymentStatus, 'complimentary')
  assert.equal((await call(open)).paymentStatus, 'unpaid')
  await assert.rejects(call({...open, operationId: randomUUID()}), /FAILED_PRECONDITION/)

  await assert.rejects(call(payment('1.01')), /FAILED_PRECONDITION/)
  const first = payment('0.30')
  const [a, b] = await Promise.all([call(first), call(first)])
  assert.deepEqual(a, b)
  assert.equal(a.depositCents, 30)
  assert.equal(a.paymentStatus, 'partially_paid')
  await assert.rejects(call({...first, amount: '0.40'}), /ALREADY_EXISTS/)
  const race = await Promise.allSettled([call(payment('0.70')), call(payment('0.70'))])
  assert.equal(race.filter(r => r.status === 'fulfilled').length, 1)
  assert.match(race.find(r => r.status === 'rejected').reason.message, /FAILED_PRECONDITION/)
  assert.equal(race.find(r => r.status === 'fulfilled').value.paymentStatus, 'paid')
  const undo = {...target, type: 'reversal', operationId: randomUUID(), reverses: first.operationId, reason: 'Correction'}
  const result = await call(undo)
  assert.equal(result.outstandingCents, 30)
  assert.equal(result.depositCents, 0)
  await assert.rejects(call({...undo, operationId: randomUUID()}), /FAILED_PRECONDITION/)
  await env.withSecurityRulesDisabled(async context => {
    const db = context.firestore()
    assert.equal((await getDoc(doc(db, 'bookingAccounts/bookings_legacy'))).exists(), false)
    assert.equal((await getDocs(collection(db, path + '/payments'))).size, 3)
    const entry = (await getDoc(doc(db, path + '/payments/' + undo.operationId))).data()
    assert.equal(entry.amountCents, -30)
    assert.equal(entry.actorUid, uid)
    assert.ok(entry.recordedAt)
    assert.equal((await getDoc(doc(db, 'bookingRequests/pending'))).data().status, 'pending')
  })
  await assert.rejects(call({...undo, operationId: randomUUID(), reverses: undo.operationId}), /FAILED_PRECONDITION/)
  await env.withSecurityRulesDisabled(async context => {
    const db = context.firestore()
    const ref = doc(db, 'bookingRequests/pending')
    await deleteDoc(ref)
    await setDoc(ref, {status: 'pending'})
    await setDoc(doc(db, 'bookingRequests/full'), {status: 'pending',checkIn:'2028-01-01',checkOut:'2028-01-02'})
  })
  await assert.rejects(call(payment('0.01')), /FAILED_PRECONDITION/)
  await call({...open, sourceId: 'full', operationId: randomUUID()})
  const paid = await call({...payment('1.00'), sourceId: 'full'})
  assert.equal(paid.depositCents, 0)
  assert.equal(paid.outstandingCents, 0)
  assert.equal(paid.paymentStatus, 'paid')
  for (const user of [env.unauthenticatedContext(), env.authenticatedContext('other'), env.authenticatedContext(uid)]) {
    const db = user.firestore()
    for (const key of [path, path + '/payments/' + first.operationId, path + '/reversals/' + first.operationId,
      'financialOperations/' + open.operationId]) {
      const ref = doc(db, key)
      await assertFails(getDoc(ref))
      await assertFails(setDoc(ref, {totalPaidCents: 999}))
      await assertFails(deleteDoc(ref))
    }
  }
})

test('Secure confirmation, history and cancellation', async t => {
  const env = await initializeTestEnvironment({projectId, firestore: {
    host: '127.0.0.1', port: 8081, rules: readFileSync('firestore.finance.rules', 'utf8')
  }})
  t.after(() => env.cleanup())
  await env.clearFirestore()
  const db = env.authenticatedContext(uid).firestore()
  const {version} = await call({type:'standard', rate:400, operationId:randomUUID(), version:null})
  const stay = {guestName: 'Test guest', email: '', phone: '', notes: '', guests: 2,
    checkIn: '2028-05-01', checkOut: '2028-05-03'}
  const manual = async (agreedTotal = 100, terms = {}) => {
    const id = randomUUID()
    const command = {type: 'manual', source: 'bookingRequests', sourceId: id, operationId: id,
      ...stay, version, agreedTotal, originalQuotedTotal: 1600, complimentary: agreedTotal === 0,
      unit: 'percentage', value: agreedTotal ? 5000 : 0, zeroApproved: false, reason: '', ...terms}
    assert.deepEqual(await call(command), await call(command))
    return id
  }
  const action = (id, type, extra = {}, source = 'bookingRequests') =>
    ({source, sourceId: id, operationId: randomUUID(), type, ...extra})
  const book = id => action(id, 'confirm', {complimentary: false})
  const pay = (id, amount) => ({...payment(amount), sourceId: id})
  await assert.rejects(manual(0, {complimentary: false}), /complimentary/)
  await assert.rejects(manual(100, {value: 10001}), /percentage/)
  await assert.rejects(manual(100, {value: 0}), /Explicit/)
  await assert.rejects(manual(100, {value: 0, zeroApproved: true}), /audit reason/)
  const waivedId = await manual(100, {value: 0, zeroApproved: true, reason: 'Owner waiver'})
  assert.equal((await call(action(waivedId, 'inspect'))).zeroApproved, true)
  const fixed = await manual(101, {unit: 'amount', value: 1234})
  const view = await call(action(fixed, 'inspect'))
  assert.equal((await getDoc(doc(db, 'bookingRequests', fixed))).data().status, 'pending')
  assert.equal((await getDoc(doc(db, 'publicAvailability', stay.checkIn))).exists(), false)
  assert.equal(view.totalPaidCents, 0)
  assert.equal(view.requiredDepositCents, 1234)
  assert.equal(view.outstandingCents, 10100)
  assert.deepEqual(view.history, [])
  const id = await manual()
  await assert.rejects(call(action(id, 'open', {agreedTotal: 100})), /Account already exists/)
  await assert.rejects(call(book(id)), /FAILED_PRECONDITION/)
  await assert.rejects(call({...book(id), complimentary: true}), /FAILED_PRECONDITION/)
  const inspect = () => call(action(id, 'overview'))
  const configure = async (unit, value, reason = '', zeroApproved = false) => {
    const {revision} = await inspect()
    return call(action(id, 'configure', {unit, value, reason, zeroApproved, revision}))
  }
  assert.equal((await inspect()).requiredDepositCents, 5000)
  assert.equal((await configure('percentage', 3333)).requiredDepositCents, 3333)
  await assert.rejects(configure('amount', 10001), /FAILED_PRECONDITION/)
  const deposit = pay(id, '25')
  await call(deposit)
  assert.equal(position(await inspect()), 'partial')
  assert.equal(remainingDeposit(await inspect()), 833)
  await assert.rejects(call(book(id)), /Required deposit/)
  await assert.rejects(configure('amount', 2500), /audit reason/)
  await assert.rejects(configure('amount', 0, 'Unapproved'), /Explicit/)
  assert.equal((await configure('amount', 2500, 'Owner adjustment')).depositBps, 2500)
  assert.equal(position(await inspect()), 'met')
  await env.withSecurityRulesDisabled(async context => {
    const changes = await getDocs(collection(context.firestore(), 'bookingAccounts/bookingRequests_' + id + '/depositChanges'))
    assert.ok(changes.docs.some(d => d.data().previousCents === 3333 && d.data().actorUid === uid
      && d.data().reason === 'Owner adjustment' && d.data().totalPaidCents === 2500))
  })
  await assert.rejects(call({...deposit, operationId: randomUUID()}), /FAILED_PRECONDITION/)
  await assert.rejects(call(action(id, 'decline')), /FAILED_PRECONDITION/)
  await assert.rejects(call(book(id), 'other'), /PERMISSION_DENIED/)
  const attempt = book(id)
  const race = await Promise.allSettled([call(attempt), call(book(id))])
  assert.equal(race.filter(r => r.status === 'fulfilled').length, 1)
  const {bookingId} = race.find(r => r.status === 'fulfilled').value
  const reservation = doc(db, 'bookings', bookingId)
  const request = doc(db, 'bookingRequests', id)
  const night = doc(db, 'publicAvailability', stay.checkIn)
  const saved = (await getDoc(reservation)).data()
  assert.equal(saved.accountId, 'bookingRequests_' + id)
  assert.equal(saved.originalQuotedTotal, 1600)
  assert.equal(saved.agreedTotal, 100)
  assert.equal((await getDoc(night)).data().bookingId, bookingId)
  await assertFails(deleteDoc(reservation))
  await assertFails(deleteDoc(request))
  await assertFails(deleteDoc(night))
  await assertFails(setDoc(doc(db, 'bookings/forged'), {...stay, status: 'confirmed', source: 'manual'}))
  const confirmed = type => action(bookingId, type, {}, 'bookings')
  await assert.rejects(call({...confirmed('reversal'), reverses: deposit.operationId,
    reason: 'Remove only payment'}), /last payment/)
  const balance = {...payment('75'), source: 'bookings', sourceId: bookingId}
  assert.equal((await call(balance)).paymentStatus, 'paid')
  const before = await call(confirmed('inspect'))
  assert.equal(before.history.length, 2)
  assert.equal(before.depositCents, 2500)
  assert.equal(before.outstandingCents, 0)
  const other = 'web'
  const guest = env.unauthenticatedContext().firestore()
  const webRequest = {...stay, email: 'guest@example.test', phone: '01234', status: 'pending',
    quotedTotal: 100, currency: 'ZAR', nights: 2, minimumStay: 1, priceBreakdown: [{}, {}],
    createdAt: serverTimestamp()}
  await assertFails(setDoc(doc(guest, 'bookingRequests', other), webRequest))
  // Legacy request predates server-verified quotes.
  await env.withSecurityRulesDisabled(ctx => setDoc(doc(ctx.firestore(), 'bookingRequests', other), webRequest))
  await assertFails(setDoc(doc(guest, 'bookingRequests/forged'), {...webRequest, accountId: id}))
  await assertFails(updateDoc(doc(db, 'bookingRequests', other), {status: 'accepted', bookingId}))
  await assertFails(deleteDoc(doc(db, 'bookingRequests', other)))
  await assertFails(setDoc(doc(db, 'publicAvailability/2028-05-04'), {bookingId, status: 'confirmed'}))
  await env.withSecurityRulesDisabled(async context => {
    await setDoc(doc(context.firestore(), 'bookings/old'), {...stay, status: 'confirmed', source: 'manual'})
  })
  const legacy = await call(action('old', 'inspect', {}, 'bookings'))
  assert.equal(legacy.paymentStatus, 'unknown')
  await call(action(other, 'open', {agreedTotal: 100}))
  const shortcut = {...pay(other, '50'), shortcut: 'deposit'}
  await assert.rejects(call(shortcut), /No payment recorded/)
  assert.equal((await call(action(other, 'inspect'))).totalPaidCents, 0)
  await assert.rejects(call(confirmed('cancel'), 'other'), /PERMISSION_DENIED/)
  const changeOwner = owner => env.withSecurityRulesDisabled(async context => {
    await updateDoc(doc(context.firestore(), 'publicAvailability/2028-05-02'), {bookingId: owner})
  })
  await changeOwner('different-booking')
  await assert.rejects(call(confirmed('cancel')), /ownership mismatch/)
  assert.equal((await getDoc(night)).data().bookingId, bookingId)
  assert.equal((await getDoc(reservation)).data().status, 'confirmed')
  await changeOwner(bookingId)
  const cancel = confirmed('cancel')
  assert.deepEqual(await call(cancel), await call(cancel))
  assert.equal((await getDoc(reservation)).data().status, 'cancelled')
  assert.equal((await getDoc(request)).data().status, 'cancelled')
  assert.equal((await getDoc(night)).exists(), false)
  assert.equal((await getDoc(doc(db, 'publicAvailability/2028-05-02'))).exists(), false)
  assert.deepEqual(await call(confirmed('inspect')), before)
  await assert.rejects(call({...balance, operationId: randomUUID()}), /FAILED_PRECONDITION/)
  await assert.rejects(call({...shortcut, amount: '49'}), /Amount changed/)
  assert.deepEqual(await call(shortcut), await call(shortcut))
  await assert.rejects(call({...shortcut, operationId: randomUUID(), reference: 'retry'}), /Amount changed/)
  await call({...pay(other, '50'), shortcut: 'full'})
  assert.equal((await call(action(other, 'inspect'))).totalPaidCents, 10000)
  const full = book(other)
  const web = await call(full)
  assert.deepEqual(await call(full), web)
  assert.equal((await getDoc(doc(db, 'bookings', web.bookingId))).data().source, 'request')
  const webAction = (type, extra) => action(web.bookingId, type, extra, 'bookings')
  await call(webAction('reversal', {reverses: shortcut.operationId, reason: 'Correction'}))
  const webView = await call(webAction('overview'))
  await call(webAction('configure', {unit: 'percentage', value: 7500, reason: 'Revised terms',
    revision: webView.revision, zeroApproved: false}))
  const topup = {...pay(web.bookingId, '25'), source: 'bookings', shortcut: 'deposit'}
  await call(topup)
  assert.equal(position(await call(webAction('overview'))), 'met')
  await call(webAction('reversal', {reverses: topup.operationId, reason: 'Correction'}))
  assert.equal(position(await call(webAction('overview'))), 'partial')
  assert.equal((await getDoc(doc(db, 'bookings', web.bookingId))).data().status, 'confirmed')
  await call(webAction('cancel'))
  const waiver = await manual()
  const waiverAccount = doc(db, 'bookingAccounts/bookingRequests_' + waiver)
  await env.withSecurityRulesDisabled(async context => {
    const ref = doc(context.firestore(), waiverAccount.path)
    const old = (await getDoc(ref)).data()
    delete old.requiredDepositCents
    delete old.depositBps
    await setDoc(ref, old)
  })
  const prior = await call(action(waiver, 'inspect'))
  assert.equal(prior.requiredDepositCents, null)
  await assert.rejects(call(book(waiver)), /Required deposit/)
  const exception = action(waiver, 'configure', {unit: 'amount', value: 0,
    reason: 'Owner waiver', revision: prior.revision, zeroApproved: true})
  await assert.rejects(call({...exception, reason: ''}), /audit reason/)
  await call(exception)
  const waived = await call(book(waiver))
  await call(action(waived.bookingId, 'cancel', {}, 'bookings'))
  const immediate = await manual()
  await call({...pay(immediate, '100'), shortcut: 'full'})
  const settled = await call(book(immediate))
  assert.equal(position(await call(action(settled.bookingId, 'overview', {}, 'bookings'))), 'full')
  await call(action(settled.bookingId, 'cancel', {}, 'bookings'))
  const combined = (requestId, amount, shortcut = 'deposit') =>
    ({...pay(requestId, amount), shortcut, confirmBooking: true})
  const firstId = await manual()
  const rival = await manual()
  await assert.rejects(call(combined(firstId, '49')), /Amount changed/)
  await assert.rejects(call(combined(firstId, '50'), 'other'), /PERMISSION_DENIED/)
  const command = combined(firstId, '50')
  const [firstResult, retry] = await Promise.all([call(command), call(command)])
  assert.deepEqual(firstResult, retry)
  const linked = firstResult.bookingId
  assert.equal((await getDoc(night)).data().bookingId, linked)
  assert.equal((await getDoc(doc(db, 'bookings', linked))).data().accountId, firstResult.accountId)
  const linkedAction = (type, extra) => action(linked, type, extra, 'bookings')
  const history = () => call(linkedAction('inspect'))
  assert.equal((await history()).history.length, 1)
  await assert.rejects(call(combined(firstId, '50')), /no longer active/)
  const conflict = combined(rival, '50')
  await assert.rejects(call(conflict), /No payment recorded/)
  assert.deepEqual((await call(action(rival, 'inspect'))).history, [])
  const separate = pay(rival, '50')
  await assert.rejects(call(separate), /No payment recorded/)
  const additional = {...payment('10'), source: 'bookings', sourceId: linked, receivedOn: '2025-12-30'}
  await call(additional)
  await call({...payment('15'), source: 'bookings', sourceId: linked})
  await call(linkedAction('reversal', {reverses: additional.operationId, reason: 'Correct receipt'}))
  const corrected = await history()
  assert.equal(corrected.outstandingCents, 3500)
  const items = paymentHistory(corrected)
  assert.equal(items[0].id, additional.operationId)
  assert.equal(items[0].reversed, true)
  assert.deepEqual(items.map(item => item.label), ['Additional payment', 'Deposit received', 'Additional payment', 'Reversal'])
  assert.equal((await getDoc(night)).data().bookingId, linked)
  await call(linkedAction('cancel'))
  await call({...separate, reference: conflict.reference})
  const recovery = await call(book(rival))
  assert.equal((await call(action(recovery.bookingId, 'inspect', {}, 'bookings'))).history.length, 1)
  await call(action(recovery.bookingId, 'cancel', {}, 'bookings'))
  const contenders = [await manual(), await manual()]
  const outcomes = await Promise.allSettled(contenders.map(candidate => call(combined(candidate, '100', 'full'))))
  assert.equal(outcomes.filter(result => result.status === 'fulfilled').length, 1)
  const winner = outcomes.find(result => result.status === 'fulfilled').value
  const loser = contenders[outcomes.findIndex(result => result.status === 'rejected')]
  assert.equal((await call(action(loser, 'inspect'))).totalPaidCents, 0)
  const upfront = await call(action(winner.bookingId, 'inspect', {}, 'bookings'))
  assert.equal(upfront.outstandingCents, 0)
  assert.deepEqual(paymentHistory(upfront).map(item => item.label), ['Full payment'])
  await call(action(winner.bookingId, 'cancel', {}, 'bookings'))
  const free = await manual(0)
  await assert.rejects(call(book(free)), /FAILED_PRECONDITION/)
  assert.ok((await call({...book(free), complimentary: true})).bookingId)
})

test('Deposit rounding and limits', () => {
  assert.equal(requirement(100, 'percentage', 1250).requiredDepositCents, 13)
  assert.equal(requirement(100, 'percentage', 1249).requiredDepositCents, 12)
  assert.equal(requirement(1500000000, 'percentage', 10000).requiredDepositCents, 1500000000)
  assert.equal(requirement(100, 'percentage', 10001), null)
  assert.equal(requirement(100, 'amount', 0.1), null)
  assert.equal(position({paymentStatus: 'unknown'}), 'unknown')
  const account = {...summarize(10000, 0, 0), requiredDepositCents: 10000, currency: 'ZAR'}
  const paid = post(account, {...payment('100'), shortcut: 'deposit'})
  assert.equal(paid.summary.depositCents, 10000)
  assert.equal(position(paid.summary), 'full')
})

test('VAT rounding and rate precedence on gross deposits', () => {
  const vat = {enabled:true,bps:1500,method:'exclusive'}
  assert.equal(terms(1600).vatCents,0)
  assert.equal(terms(1600,vat).requiredDepositCents,92000)
  const included = terms(1600,{...vat,method:'inclusive'})
  assert.equal(included.netCents,139130)
  assert.equal(included.vatCents,20870)
  assert.equal(terms(1,{...vat,bps:1250}).vatCents,13)
  const season = {name:'Peak',startDate:'2028-04-02',endDate:'2028-04-08',nightlyRate:500}
  const mixed = quotation('2028-04-01','2028-04-04',2,{vat,currency:'ZAR',nightlyRate:400},
    [season,{...season,endDate:'2028-04-02',nightlyRate:600}])
  assert.equal(mixed.snapshot.grossCents,345000)
})

test('Private VAT registration, authoritative quotes and immutable agreements', async t => {
  const env = await initializeTestEnvironment({projectId, firestore: {
    host:'127.0.0.1',port:8081,rules:readFileSync('firestore.finance.rules','utf8')
  }})
  t.after(()=>env.cleanup())
  await env.clearFirestore()
  const guest = env.unauthenticatedContext().firestore()
  const admin = env.authenticatedContext(uid).firestore()
  const change = data => call({...data,operationId:randomUUID()})
  const base = await change({type:'standard',rate:401,version:null})
  const vat = {type:'vat',version:base.version,enabled:true,bps:1500,method:'exclusive',
    approved:true,registration:'4123456789'}
  for (const actor of [null,'other']) {
    await assert.rejects(call({...vat,operationId:randomUUID()},actor))
    await assert.rejects(call({type:'readVat'},actor))
  }
  for (const invalid of [{approved:false},{registration:'bad'},{method:'free'},{bps:0},{bps:150.5}])
    await assert.rejects(change({...vat,...invalid}),/INVALID_ARGUMENT/)
  const {version} = await change(vat)
  await assert.rejects(change(vat),/Pricing changed/)
  for (const path of ['privateBusiness/vat','pricingHistory/'+version]) {
    await assertFails(getDoc(doc(guest,path)))
    await assertFails(setDoc(doc(admin,path),{}))
  }
  const settings = (await getDoc(doc(guest,'pricingSettings/default'))).data()
  assert.equal(JSON.stringify(settings).includes(vat.registration),false)
  await assertFails(setDoc(doc(admin,'pricingSettings/default'),settings))
  const snapshot = terms(802,settings.vat,version)
  const request = {type:'request',operationId:randomUUID(),guestName:'Guest',phone:'12345',
    email:'guest@example.test',notes:'',guests:2,checkIn:'2028-05-01',checkOut:'2028-05-02',snapshot}
  await assert.rejects(call({...request,snapshot:{...snapshot,grossCents:1}},null),/Pricing changed/)
  await assert.rejects(call({...request,agreedTotal:1},null),/Invalid request/)
  const {requestId} = await call(request,null)
  const action = (type,data={}) => change({type,source:'bookingRequests',sourceId:requestId,...data})
  await action('open',{agreedTotal:802})
  const view = await action('inspect')
  assert.equal(view.agreedTotalCents,92230)
  assert.equal(view.requiredDepositCents,46115)
  const period = {name:'Peak',startDate:'2028-04-01',endDate:'2028-04-08',nightlyRate:500,minimumStay:1}
  const peak = await change({type:'period',period,id:null,version})
  await assert.rejects(change({type:'period',period,id:null,version:peak.version}),/cannot overlap/)
  const special = await change({type:'period',id:null,version:peak.version,period:{...period,endDate:period.startDate,nightlyRate:600}})
  const specialQuote = terms(2200,settings.vat,special.version)
  await call({...request,operationId:randomUUID(),checkIn:'2028-04-01',checkOut:'2028-04-03',snapshot:specialQuote},null)
  await change({...vat,version:special.version,enabled:false})
  await assert.rejects(call({...request,operationId:randomUUID()},null),/Pricing changed/)
  assert.deepEqual((await action('inspect')).agreement,view.agreement)
  await action('amendVat',{revision:view.revision,method:'inclusive',reason:'Agreed with guest'})
  const edited = await action('inspect')
  assert.equal(edited.agreedTotalCents,80200)
  assert.equal(edited.requiredDepositCents,40100)
  assert.equal((await getDoc(doc(admin,'bookingRequests',requestId))).data().quotation.grossCents,92230)
  await call({...payment('1'),sourceId:requestId})
  await assert.rejects(action('amendVat',{revision:(await action('inspect')).revision,
    method:'exclusive',reason:'Change'}),/without history/)
  const {bookingId} = await call({...payment('801'),sourceId:requestId,shortcut:'full',confirmBooking:true})
  const confirmed = await inspectBooking(bookingId)
  await call(refund(bookingId,confirmed.revision,'100'))
  const after = await inspectBooking(bookingId)
  assert.equal(after.outstandingCents,10000)
  assert.deepEqual(after.agreement,edited.agreement)
  const [credit,returned] = await Promise.allSettled([
    call({...payment('10'),source:'bookings',sourceId:bookingId}),
    call(refund(bookingId,after.revision,'20'))
  ])
  assert.equal(credit.status,'fulfilled')
  if (returned.status === 'rejected') assert.match(returned.reason.message,/Account changed/)
  const final = await inspectBooking(bookingId)
  assert.equal(final.outstandingCents,returned.status === 'fulfilled' ? 11000 : 9000)
  assert.deepEqual(final.agreement,edited.agreement)
})

const bookingCommand = (sourceId,type,data={}) => ({
  source:'bookings',sourceId,type,operationId:randomUUID(),...data
})
const historic = (id, entries=[], extra={}) => bookingCommand(id,'reconcile',{
  price:'100.50',deposit:'',notes:'Verified against owner records',zeroApproved:false,complimentary:false,
  mode:entries.length ? 'payments' : 'unpaid',entries,...extra
})
const received = (amount,reference='') => ({amount,reference,method:'',receivedOn:''})
const refund = (id, revision, amount, reference=randomUUID()) => bookingCommand(id,'refund',{
  revision,amount,reference,method:'EFT',refundedOn:'2026-01-03',reason:'Returned to guest'
})
async function historicalFixtures(t) {
  const env = await initializeTestEnvironment({projectId,firestore:{
    host:'127.0.0.1',port:8081,rules:readFileSync('firestore.finance.rules','utf8')
  }})
  t.after(()=>env.cleanup())
  await env.clearFirestore()
  const original = {status:'confirmed',checkIn:'2026-01-01',checkOut:'2026-01-02',guests:2,guestName:'Historical guest'}
  await env.withSecurityRulesDisabled(async context=>{
    const db = context.firestore()
    await setDoc(doc(db,'bookings/old'),original)
    await setDoc(doc(db,'bookings/other'),{...original,checkIn:'2025-01-01',checkOut:'2025-01-02',agreedTotal:100.50})
    await setDoc(doc(db,'bookings/archive'),{...original,status:'cancelled'})
    await setDoc(doc(db,'publicAvailability/2026-01-01'),{bookingId:'old',status:'confirmed'})
  })
  const db = env.authenticatedContext(uid).firestore()
  return {original,db,stay:doc(db,'bookings/old'),night:doc(db,'publicAvailability/2026-01-01')}
}
const inspectBooking = id => call(bookingCommand(id,'inspect'))

test('Historical reconciliation preserves original records, unknown details and explicit opening balances', async t=>{
  const {original,stay,night} = await historicalFixtures(t)
  assert.equal((await inspectBooking('old')).paymentStatus,'unknown')
  const command = historic('old',[received('10'),{...received('30.25','known'),method:'Cash',receivedOn:'2026-01-01'}],{deposit:'50'})
  for (const actor of [null,'stranger']) await assert.rejects(call(command,actor),/UNAUTHENTICATED|PERMISSION_DENIED/)
  await assert.rejects(call(historic('other',[],{price:'99'})),/price mismatch/)
  await assert.rejects(call(historic('old',[received('101')])),/exceed/)
  await assert.rejects(call(historic('old',[received('5','x'),received('2',' X ')])),/Duplicate/)
  await assert.rejects(call(historic('old',[],{deposit:'0'})),/approvals/)
  await assert.rejects(call(historic('old',[],{notes:' '})),/notes/)
  assert.equal((await inspectBooking('old')).paymentStatus,'unknown')
  const race = await Promise.allSettled([call(command),call({...command,operationId:randomUUID()})])
  assert.equal(race.filter(r=>r.status==='fulfilled').length,1)
  await assert.rejects(call(historic('old')),/already exists/)
  const view = await inspectBooking('old')
  assert.equal(view.agreement,null)
  assert.equal(view.reconciliation.actorUid,uid)
  assert.ok(Date.parse(view.reconciliation.recordedAt))
  assert.equal(view.paymentStatus,'partially_paid')
  assert.equal(view.requiredDepositCents,5000)
  assert.equal(view.outstandingCents,6025)
  assert.deepEqual(paymentHistory(view).map(row=>row.day),['2026-01-01',null])
  assert.equal(paymentHistory(view)[1].method,null)
  const saved = (await getDoc(stay)).data()
  for (const key of Object.keys(original)) assert.equal(saved[key],original[key])
  assert.equal(saved.agreedTotal,undefined)
  assert.equal((await getDoc(night)).data().bookingId,'old')
  const unpaid = historic('other')
  assert.deepEqual(await call(unpaid),await call(unpaid))
  assert.equal((await inspectBooking('other')).paymentStatus,'unpaid')
  assert.equal((await inspectBooking('other')).requiredDepositCents,null)
  await call(historic('archive',[received('100.50')],{mode:'opening'}))
  const archived = await inspectBooking('archive')
  assert.equal(archived.paymentStatus,'paid')
  assert.equal(paymentHistory(archived)[0].label,'Historical opening balance')
  assert.equal(paymentHistory(archived)[0].day,null)
  await call(refund('archive',archived.revision,'100.50'))
  assert.equal((await inspectBooking('archive')).totalPaidCents,0)
})

test('Refunds are immutable, capped, concurrent-safe and independent of cancellation',async t=>{
  const {stay,night,db} = await historicalFixtures(t)
  await call(historic('old',[received('100.50','BANK-1')],{deposit:'50'}))
  const initial = await inspectBooking('old')
  const first = refund('old',initial.revision,'25.25','RF1')
  for (const actor of [null,'stranger']) await assert.rejects(call(first,actor),/UNAUTHENTICATED|PERMISSION_DENIED/)
  for (const invalid of [{reason:''},{reference:''},{amount:'0'},{refundedOn:'2099-01-01'},{amount:'1.111'},{source:'bookingRequests'}])
    await assert.rejects(call({...first,...invalid}),/INVALID_ARGUMENT/)
  await assert.rejects(call({...first,reference:'bank-1'}),/reference/)
  const [a,b] = await Promise.all([call(first),call(first)])
  assert.deepEqual(a,b)
  await assert.rejects(call({...first,amount:'1'}),/already used/)
  let view = await inspectBooking('old')
  assert.equal(view.totalPaidCents,7525)
  assert.equal(view.outstandingCents,2525)
  assert.equal(view.totalReceivedCents,10050)
  assert.equal(view.paymentStatus,'partially_paid')
  await assert.rejects(call(refund('old',view.revision,'1',' rf1 ')),/reference/)
  await assert.rejects(call(refund('old',view.revision,'75.26')),/exceeds/)
  const race = await Promise.allSettled([call(refund('old',view.revision,'40')),call(refund('old',view.revision,'40'))])
  assert.equal(race.filter(r=>r.status==='fulfilled').length,1)
  view = await inspectBooking('old')
  assert.equal(view.totalRefundedCents,6525)
  assert.equal(view.totalPaidCents,3525)
  await call(refund('old',view.revision,'35.25'))
  view = await inspectBooking('old')
  assert.equal(view.totalPaidCents,0)
  assert.equal(view.outstandingCents,10050)
  assert.equal(view.history.length,4)
  assert.equal((await getDoc(stay)).data().status,'confirmed')
  assert.equal((await getDoc(night)).data().bookingId,'old')
  assert.equal(paymentHistory(view).filter(e=>e.label==='Refund').length,3)
  await assertFails(updateDoc(doc(db,'bookingAccounts/bookings_old/payments/'+first.operationId),{amountCents:0}))
  await assert.rejects(call(bookingCommand('old','reversal',{reverses:first.operationId,reason:'Wrong type'})),/Original payment/)
  const paid = {...payment('30'),source:'bookings',sourceId:'old'}
  await call(paid)
  await call({...payment('15'),source:'bookings',sourceId:'old'})
  await call(bookingCommand('old','reversal',{reverses:paid.operationId,reason:'Correction'}))
  view = await inspectBooking('old')
  assert.equal(view.totalRefundedCents,10050)
  assert.equal(view.totalReceivedCents,11550)
  assert.ok(paymentHistory(view).some(e=>e.label==='Reversal'))
  await call(bookingCommand('old','cancel'))
  assert.deepEqual(await inspectBooking('old'),view)
  await call(refund('old',view.revision,'15'))
  assert.equal((await inspectBooking('old')).totalPaidCents,0)
  assert.equal((await getDoc(stay)).data().status,'cancelled')
  assert.equal((await getDoc(night)).exists(),false)
})

test('Private business settings, frozen terms and atomic invoice lifecycle',async t=>{
  const {db} = await historicalFixtures(t)
  const op = (type,data={})=>({type,operationId:randomUUID(),...data})
  for (const type of ['business','saveBusiness','invoices','getPdf','retryPdf','retryEmail','resendEmail']) {
    await assert.rejects(call(op(type),'other'),/PERMISSION_DENIED/)
    await assert.rejects(call(op(type),null),/UNAUTHENTICATED/)
  }
  const {values} = await call(op('business'))
  assert.equal(values.depositBps,5000)
  assert.equal(values.days,7)
  assert.equal(values.bank,'')
  const save = (changes,version=null)=>call(op('saveBusiness',{version,values:{...values,...changes}}))
  for(const changes of [{days:-1},{depositBps:0},{prefix:'../'},{bank:'Incomplete'},{email:'invalid'}])
    await assert.rejects(save(changes),/INVALID_ARGUMENT/)
  const saved = await save({depositBps:3000,days:5})
  const {version} = await call(op('standard',{rate:400,version:null}))
  const pending = async day=>{
    const {requestId:sourceId} = await call(op('request',{guestName:'Sample Guest',email:'guest@example.test',
      guests:2,phone:'12345',notes:'',checkIn:'2035-03-'+day,checkOut:'2035-03-'+(day+1),
      snapshot:{...terms(800,{enabled:false,bps:1500,method:'exclusive'},version),...requirement(80000,'percentage',3000)}}),null)
    await call({...open,sourceId,operationId:randomUUID(),agreedTotal:800})
    return sourceId
  }
  const publicPricing = (await getDoc(doc(db,'pricingSettings/default'))).data()
  assert.equal(quotation('2035-03-10','2035-03-11',2,publicPricing,[]).snapshot.requiredDepositCents,24000)
  assert.equal(publicPricing.bank,undefined)
  const first = await pending(10)
  const second = await pending(12)
  const inspect = sourceId=>call(op('inspect',{...target,sourceId}))
  const before = await inspect(first)
  assert.equal(before.requiredDepositCents,24000)
  assert.equal(before.deadline,'2035-03-05')
  await call(op('billing',{...target,sourceId:first,customer:{...before.customer,address:'Example Street'},
    revision:before.revision,deadline:'2035-03-06'}))
  const confirm = (sourceId,amount,shortcut)=>({...payment(amount),sourceId,shortcut,confirmBooking:true})
  const deposit = confirm(first,'240','deposit')
  const [booked,duplicate] = await Promise.all([call(deposit),call(deposit),call(confirm(second,'800','full'))])
  assert.deepEqual(booked,duplicate)
  const list = ()=>call(op('invoices'))
  const rows = await list()
  assert.equal(rows.length,2)
  assert.deepEqual(rows.map(r=>r.reference.slice(-4)).sort(),['0001','0002'])
  const row = rows.find(r=>r.bookingId===booked.bookingId)
  assert.equal(row.deadline,'2035-03-06')
  assert.deepEqual(row.documents.map(d=>d.stage),['deposit'])
  assert.deepEqual(rows.find(r=>r!==row).documents.map(d=>d.stage),['paid'])
  const id = row.documents[0].id
  const email = row.documents[0].email
  assert.equal(email.state,'captured')
  assert.equal(email.history.length,1)
  assert.equal(email.bcc,null)
  const upfront = rows.find(r=>r!==row).documents[0].email
  assert.equal(upfront.bcc,values.copy)
  assert.equal(upfront.state,'captured')
  const resend={id,revision:email.revision,confirmed:true,reason:'Guest requested another copy'}
  for(const patch of [{confirmed:false},{reason:''},{recipient:'x@example.test\r\nBcc: rogue@example.test'},
    {attachment:'other'},{bcc:'rogue@example.test'}])
    await assert.rejects(call(op('resendEmail',{...resend,...patch})),/INVALID_ARGUMENT/)
  await assert.rejects(call(op('retryEmail',resend)),/INVALID_ARGUMENT/)
  const results=await Promise.allSettled([1,2].map(()=>call(op('resendEmail',resend))))
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1)
  const refreshed=async()=> (await list()).find(r=>r.reference===row.reference)
  const audit=(await refreshed()).documents[0].email.history
  assert.equal(audit.length,2)
  assert.equal(audit[0].actor,uid)
  assert.equal(audit[0].reason,resend.reason)
  for(const path of ['emailQueue/'+row.reference+'-deposit-v1','privateBusiness/settings','invoiceCounters/'+row.reference.split('-')[1],
    'invoices/'+row.reference,'documentJobs/'+id,'issuedDocuments/'+id,'issuedDocuments/'+id+'/parts/0']) {
    await assertFails(getDoc(doc(db,path)))
    await assertFails(setDoc(doc(db,path),{}))
  }
  const pdf = async()=> (await call(op('getPdf',{id}))).pdf
  const original = await pdf()
  assert.ok(original.startsWith('JVBER'))
  await save({prefix:'NEW',name:'Updated sample'},saved.version)
  await call(op('retryPdf',{id}))
  const pay = amount=>call({...payment(amount),source:'bookings',sourceId:booked.bookingId})
  await pay('100')
  assert.equal((await refreshed()).documents[0].email.history.length,2)
  assert.equal((await list()).find(r=>r.reference===row.reference).documents.length,2)
  await pay('460')
  const paid = (await list()).find(r=>r.reference===row.reference)
  assert.equal(paid.balance,0)
  assert.equal(paid.documents[2].email.state,'captured')
  assert.equal(paid.documents[2].email.bcc,values.copy)
  assert.deepEqual(paid.documents.map(d=>d.stage),['deposit','statement','paid'])
  assert.ok(paid.documents.every(d=>d.status==='Ready' && d.hash.length===64))
  await call(refund(booked.bookingId,(await inspectBooking(booked.bookingId)).revision,'100'))
  assert.equal(await pdf(),original)
  assert.equal((await list()).find(r=>r.reference===row.reference).balance,10000)
  assert.equal((await refreshed()).documents.length,4)
  await pay('100')
  const later=(await refreshed()).documents[4].email
  assert.equal(later.state,'review')
  assert.deepEqual(later.history,[])
  await call(historic('old'))
  assert.equal((await list()).length,2)
})

test('Legacy price locks, reconciliation and replay preserve quotes and create no document or delivery jobs',async t=>{
  const fixture = JSON.parse(readFileSync('tests/finance-history.fixture.json','utf8'))
  const env = await initializeTestEnvironment({projectId,firestore:{
    host:'127.0.0.1',port:8081,rules:readFileSync('firestore.production.rules','utf8')
  }})
  t.after(()=>env.cleanup())
  await env.clearFirestore()
  await env.withSecurityRulesDisabled(async context=>{
    const db = context.firestore()
    for (const [name,rows] of Object.entries(fixture)) {
      for (const [id,row] of Object.entries(rows)) await setDoc(doc(db,name,id),row)
    }
    await setDoc(doc(db,'privateBusiness/vat'),{registration:'4000000000'})
  })
  assert.equal((await call({...target,type:'overview',operationId:randomUUID()})).paymentStatus,'unknown')
  await assert.rejects(call({...open,operationId:randomUUID(),agreedTotal:800}),/price mismatch/)
  await call({...open,operationId:randomUUID(),agreedTotal:700})
  const command = historic('old',[received('100.50')],{mode:'opening'})
  assert.deepEqual(await call(command),await call(command))
  assert.equal((await inspectBooking('archive')).paymentStatus,'unknown')
  await env.withSecurityRulesDisabled(async context=>{
    const db = context.firestore()
    for (const [name,rows] of Object.entries(fixture)) {
      for (const [id,row] of Object.entries(rows)) {
        const after = (await getDoc(doc(db,name,id))).data()
        for (const key of Object.keys(row)) assert.deepEqual(after[key],row[key])
      }
    }
    assert.equal((await getDoc(doc(db,'bookingAccounts/bookingRequests_pending'))).data().registration,'')
    for (const name of ['invoices','invoiceCounters','documentJobs','issuedDocuments','emailQueue']) {
      assert.ok((await getDocs(collection(db,name))).empty)
    }
  })
})

test('Confirmed booking edits preserve agreements, availability, receipts and issued documents',async t=>{
  const {db} = await historicalFixtures(t)
  const env = await initializeTestEnvironment({projectId,firestore:{host:'127.0.0.1',port:8081}})
  t.after(()=>env.cleanup())
  const standard=await call({type:'standard',rate:400,operationId:randomUUID(),version:null})
  const {version}=await call({type:'vat',enabled:true,bps:1500,method:'exclusive',approved:true,
    registration:'4000000000',operationId:randomUUID(),version:standard.version})
  const id=randomUUID()
  const details={guestName:'First name',email:'guest@example.test',phone:'1234',notes:'',
    guests:2,checkIn:'2032-05-01',checkOut:'2032-05-03'}
  await call({...details,source:'bookingRequests',sourceId:id,operationId:id,type:'manual',version,
    agreedTotal:1000,originalQuotedTotal:1600,unit:'percentage',value:5000,method:'exclusive',
    zeroApproved:false,reason:'',complimentary:false})
  const deposit={...payment('575'),sourceId:id,shortcut:'deposit',confirmBooking:true}
  const {bookingId}=await call(deposit)
  const reservation=doc(db,'bookings',bookingId)
  const original=(await getDoc(reservation)).data()
  const account=await inspectBooking(bookingId)
  const edit=(changes={})=>bookingCommand(bookingId,'editBooking',{
    ...details,revision:account.revision,editRevision:null,...changes})
  const readPrivate=async path=>{
    let result
    await env.withSecurityRulesDisabled(async context=>{
      result=(await getDoc(doc(context.firestore(),path))).data()
    })
    return result
  }
  const issued='issuedDocuments/'+deposit.operationId
  const pdf=await readPrivate(issued)
  const email='emailQueue/'+pdf.delivery.eventId
  const queue=await readPrivate(email)
  const receipt='bookingAccounts/'+original.accountId+'/payments/'+deposit.operationId
  const receivedBefore=await readPrivate(receipt)
  for(const actor of [null,'other']) await assert.rejects(call(edit(),actor),/UNAUTHENTICATED|PERMISSION_DENIED/)
  for(const bad of [{guests:0},{guests:6},{checkOut:'2032-05-01'},{checkOut:'2032-06-02'},
    {guestName:' '},{email:'invalid'},{notes:'x'.repeat(2001)},{status:'cancelled'},{totalPaidCents:0}]) {
    await assert.rejects(call(edit(bad)))
  }
  const adjustment={baseCents:120000,unit:'percentage',value:4000,zeroApproved:false,reason:'Owner approval'}
  for(const bad of [{baseCents:40000},{reason:''},{unit:'amount',value:140000},{value:0},
    {baseCents:120001},{method:'inclusive'}]) {
    await assert.rejects(call(edit({adjustment:{...adjustment,...bad}})))
  }
  const contact=edit({guestName:'Changed name',email:'updated@example.test',phone:'0123456',
    notes:'Arrives late',guests:4,checkIn:'2032-05-02',checkOut:'2032-05-05'})
  const result=await call(contact)
  assert.deepEqual(await call(contact),result)
  assert.equal(result.bookingId,bookingId)
  const saved=(await getDoc(reservation)).data()
  for (const key of Object.keys(details)) assert.equal(saved[key],contact[key])
  assert.equal(saved.status,'confirmed')
  assert.equal(saved.agreedTotal,1150)
  assert.equal(saved.originalQuotedTotal,original.originalQuotedTotal)
  assert.equal((await getDoc(doc(db,'publicAvailability/2032-05-01'))).exists(),false)
  for (const date of ['02','03','04']) {
    assert.equal((await getDoc(doc(db,'publicAvailability/2032-05-'+date))).data().bookingId,bookingId)
  }
  assert.equal((await getDoc(doc(db,'publicAvailability/2032-05-05'))).exists(),false)
  assert.deepEqual((await inspectBooking(bookingId)).agreement,account.agreement)
  assert.equal((await inspectBooking(bookingId)).customer.email,contact.email)
  assert.deepEqual(await readPrivate(email),queue)
  await assert.rejects(call(edit()),/changed/)
  await call({type:'vat',enabled:false,registration:'',bps:1200,method:'inclusive',version,operationId:randomUUID()})
  const change={...contact,operationId:randomUUID(),revision:contact.operationId,
    editRevision:contact.operationId,adjustment}
  await call(change)
  const revised=await inspectBooking(bookingId)
  assert.equal(revised.agreedTotalCents,138000)
  assert.equal(revised.outstandingCents,80500)
  assert.equal(revised.requiredDepositCents,55200)
  assert.equal(revised.agreement.vatCents,18000)
  assert.equal(revised.agreement.version,version)
  assert.equal(revised.agreement.method,'exclusive')
  assert.deepEqual(revised.history,account.history)
  assert.deepEqual(await readPrivate(issued),pdf)
  assert.deepEqual(await readPrivate(receipt),receivedBefore)
  const auditPath='bookings/'+bookingId+'/edits/'+change.operationId
  const audit=await readPrivate(auditPath)
  assert.equal(audit.actorUid,uid)
  assert.ok(audit.recordedAt.toMillis())
  assert.equal(audit.reason,adjustment.reason)
  assert.equal(audit.financialBefore.agreedTotalCents,115000)
  assert.equal(audit.financialAfter.agreedTotalCents,138000)
  await assertFails(getDoc(doc(db,auditPath)))
  const extra={...payment('25'),source:'bookings',sourceId:bookingId}
  await call(extra)
  await assert.rejects(call({...contact,revision:change.operationId,editRevision:change.operationId,
    operationId:randomUUID()}),/changed/)
  await call(bookingCommand(bookingId,'reversal',{reverses:extra.operationId,reason:'Wrong receipt'}))
  assert.equal((await inspectBooking(bookingId)).totalPaidCents,57500)
  assert.equal((await inspectBooking(bookingId)).history.length,3)
  await assert.rejects(call(bookingCommand(bookingId,'reversal',{reverses:extra.operationId,reason:'Again'})),/already reversed/)
})

test('Unreconciled stays support safe edits, concurrent owners and conflicting calendar changes',async t=>{
  const {db,night,stay}=await historicalFixtures(t)
  const fields={guestName:'Historical guest',email:'',phone:'',guests:3,notes:'New note',
    checkIn:'2026-01-01',checkOut:'2026-01-02',revision:null,editRevision:null}
  const edit=(id,change={})=>bookingCommand(id,'editBooking',{...fields,...change})
  await assert.rejects(call(edit('archive')),/confirmed/)
  await assert.rejects(call(edit('old',{adjustment:{baseCents:10000,unit:'amount',
    value:5000,zeroApproved:false,reason:'Attempt'}})),/Reconcile/)
  await assert.rejects(call(edit('other')),/conflict/)
  await assert.rejects(call(edit('old',{checkIn:'2025-01-01',checkOut:'2025-01-02'})),/overlap/)
  assert.equal((await getDoc(night)).data().bookingId,'old')
  const second='Nbzy0E5IpcaOlyX2W1deFSowOD93'
  const race=await Promise.allSettled([call(edit('old')),call(edit('old',{notes:'Second owner'}),second)])
  assert.equal(race.filter(row=>row.status==='fulfilled').length,1)
  assert.match(race.find(row=>row.status==='rejected').reason.message,/changed/)
  const saved=(await getDoc(stay)).data()
  assert.equal(saved.financeRevision,undefined)
  assert.equal((await inspectBooking('old')).paymentStatus,'unknown')
  const clash={checkIn:'2033-06-03',checkOut:'2033-06-05'}
  const competing=await Promise.allSettled([call(edit('old',{...clash,editRevision:saved.editRevision})),
    call(edit('other',clash),second)])
  assert.equal(competing.filter(row=>row.status==='fulfilled').length,1)
  const winner=competing.find(row=>row.status==='fulfilled').value.bookingId
  for(const day of ['03','04']) {
    assert.equal((await getDoc(doc(db,'publicAvailability/2033-06-'+day))).data().bookingId,winner)
  }
  await call(historic('old',[received('20')]))
  const history=await inspectBooking('old')
  const current=(await getDoc(stay)).data()
  await call(edit('old',{checkIn:current.checkIn,checkOut:current.checkOut,revision:history.revision,
    editRevision:current.editRevision,adjustment:{baseCents:12050,unit:'amount',value:3000,
      zeroApproved:false,reason:'Confirmed historical correction'}}))
  const adjusted=await inspectBooking('old')
  assert.equal(adjusted.agreement,null)
  assert.equal(adjusted.agreedTotalCents,12050)
  assert.equal(adjusted.totalPaidCents,2000)
  assert.deepEqual(adjusted.history,history.history)
})

test('R4,000 ledger keeps original PDFs and advances the current document on every financial change',async t=>{
  const env=await initializeTestEnvironment({projectId,firestore:{
    host:'127.0.0.1',port:8081,rules:readFileSync('firestore.finance.rules','utf8')
  }})
  t.after(()=>env.cleanup())
  await env.clearFirestore()
  const {version}=await call({type:'standard',rate:550,operationId:randomUUID(),version:null})
  const id=randomUUID()
  const details={guestName:'Example',email:'guest@example.test',phone:'12345',notes:'',
    guests:2,checkIn:'2034-05-01',checkOut:'2034-05-05'}
  const request={source:'bookingRequests',sourceId:id}
  await call({...details,...request,operationId:id,type:'manual',version,agreedTotal:4000,
    originalQuotedTotal:4400,unit:'percentage',value:5000,zeroApproved:false,reason:'',complimentary:false})
  const initial=await call({...request,type:'inspect',operationId:randomUUID()})
  assert.deepEqual([initial.totalPaidCents,initial.outstandingCents],[0,400000])
  const deposit={...payment('2000'),sourceId:id,confirmBooking:true,shortcut:'deposit'}
  const {bookingId}=await call(deposit)
  const list=()=>call({operationId:randomUUID(),type:'invoices'})
  const readPdf=async id=>(await call({operationId:randomUUID(),type:'getPdf',id})).pdf
  const receipts=[]
  const versions=[]
  let reference
  async function check(command,stage,paid,balance,emailState) {
    const reply=await call(command)
    assert.deepEqual(await call(command),reply)
    const rows=await list()
    assert.equal(rows.length,1)
    const [row]=rows
    reference ??= row.reference
    assert.equal(row.reference,reference)
    const doc=row.documents.at(-1)
    assert.equal(doc.version,versions.length+1)
    assert.equal(row.latestId,command.operationId)
    assert.equal(doc.id,row.latestId)
    assert.equal(doc.status,'Ready')
    assert.equal(doc.stage,stage)
    assert.equal(doc.email?.state,emailState)
    assert.equal(row.status==='PAID IN FULL',balance===0)
    assert.deepEqual([row.received,row.balance],[paid*100,balance*100])
    assert.deepEqual([doc.totalPaidCents,doc.agreedTotalCents],[paid*100,(paid+balance)*100])
    const bytes=await readPdf(doc.id)
    versions.push({id:doc.id,bytes,date:doc.date,hash:doc.hash})
    if(emailState==='captured')receipts.push({doc,bytes})
    return doc
  }
  await check(deposit,'deposit',2000,2000,'captured')
  const pay=amount=>({...payment(amount),source:'bookings',sourceId:bookingId})
  const extra=pay('1000')
  await check(extra,'statement',3000,1000)
  await check({...pay('1000'),shortcut:'full'},'paid',4000,0,'captured')
  const revision=async()=>(await inspectBooking(bookingId)).revision
  await check(refund(bookingId,await revision(),'500'),'correction',3500,500)
  await check(bookingCommand(bookingId,'reversal',{reverses:extra.operationId,reason:'Correction'}),
    'correction',2500,1500)
  await check(pay('1500'),'paid',4000,0,'review')
  await check(refund(bookingId,await revision(),'4000'),'correction',0,4000)
  const changed=await check(bookingCommand(bookingId,'configure',{unit:'amount',value:50000,
    zeroApproved:false,reason:'Approved',revision:await revision()}),'adjustment',0,4000)
  assert.equal(changed.requiredDepositCents,50000)
  const edited=await check(bookingCommand(bookingId,'editBooking',{...details,revision:await revision(),
    editRevision:null,adjustment:{baseCents:360000,unit:'percentage',value:5000,
      zeroApproved:false,reason:'Approved reduction'}}),'adjustment',0,3600)
  assert.equal(edited.requiredDepositCents,180000)
  const [row]=await list()
  assert.equal(row.documents.length,versions.length)
  for(const [index,doc] of row.documents.entries()) {
    assert.deepEqual({id:doc.id,date:doc.date,hash:doc.hash,bytes:await readPdf(doc.id)},versions[index])
  }
  await env.withSecurityRulesDisabled(async context=>{
    const db=context.firestore()
    assert.equal((await getDocs(collection(db,'emailQueue'))).size,3)
    assert.equal((await getDocs(collection(db,'issuedDocuments'))).size,9)
    for(const {doc:version,bytes} of receipts) {
      const issued=(await getDoc(doc(db,'issuedDocuments',version.id))).data()
      assert.equal(issued.quotedTotalCents,440000)
      assert.equal(issued.bookingId,bookingId)
      assert.equal(issued.guest.phone,'12345')
      const queue=doc(db,'emailQueue',issued.delivery.eventId)
      const attempts=await getDocs(collection(queue,'attempts'))
      assert.equal(attempts.size,1)
      const mime=(await getDoc(doc(attempts.docs[0].ref,'capture','0'))).data().bytes.toUint8Array()
      assert.ok(Buffer.from(mime).toString().replace(/\s/g,'').includes(bytes))
    }
  })
})
