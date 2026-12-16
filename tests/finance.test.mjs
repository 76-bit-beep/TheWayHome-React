import {Buffer} from 'node:buffer'
import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {initializeTestEnvironment, assertFails} from '@firebase/rules-unit-testing'
import {doc, getDoc, setDoc, deleteDoc, getDocs, collection} from 'firebase/firestore'
import {authorize} from '../functions/index.js'
import {agreedCents, cents, summarize, validate} from '../functions/ledger.js'

const uid = 'qCMUIllRSgRmTucv7Tlqz5PJ3gl2'
const projectId = 'demo-thewayhome'
const target = {source: 'bookingRequests', sourceId: 'pending'}
const open = {...target, operationId: randomUUID(), type: 'open', agreedTotal: 1}
const payment = amount => ({...target, operationId: randomUUID(), type: 'payment',
  amount, reference: 'test', method: 'cash', receivedOn: '2026-01-01'})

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
    host: '127.0.0.1', port: 8081, rules: readFileSync('firestore.rules', 'utf8')
  }})
  t.after(() => env.cleanup())
  await env.clearFirestore()
  const path = 'bookingAccounts/bookingRequests_pending'
  await env.withSecurityRulesDisabled(async context => {
    const db = context.firestore()
    await setDoc(doc(db, 'bookingRequests/pending'), {status: 'pending', quotedTotal: 50})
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
    await setDoc(doc(db, 'bookingRequests/full'), {status: 'pending'})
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
