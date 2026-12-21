import {mailbox} from './email.js'
import {revisedTerms} from './bookingEdit.js'
import {schedule} from './documents.js'
import {remainingDeposit} from './deposit.js'
import {requireValid} from './ledger.js'

// Same UTC, check-out exclusive convention as the customer calendar.

export const getBookedNights = (checkIn, checkOut, limit = 30) => {
  const datePattern = /^\d{4}-\d{2}-\d{2}$/

  if (
    typeof checkIn !== 'string' ||
    typeof checkOut !== 'string' ||
    !datePattern.test(checkIn) ||
    !datePattern.test(checkOut)
  ) {
    requireValid(false, 'Invalid booking date format')
  }

  const current = new Date(`${checkIn}T00:00:00Z`)
  const end = new Date(`${checkOut}T00:00:00Z`)

  if (
    !Number.isFinite(current.getTime()) ||
    !Number.isFinite(end.getTime()) ||
    current.toISOString().slice(0,10) !== checkIn ||
    end.toISOString().slice(0,10) !== checkOut ||
    current >= end
  ) {
    requireValid(false, 'Invalid booking dates')
  }

  const stayNights = Math.round(
    (end.getTime() - current.getTime()) / 86400000
  )

  if (stayNights > limit) {
    requireValid(false, 'Maximum booking duration is '+limit+' nights')
  }

  const nights = []

  while (current < end) {
    nights.push(current.toISOString().slice(0,10))
    current.setUTCDate(current.getUTCDate() + 1)
  }

  return nights
}

export function manualRequest(command, createdAt) {
  const {guestName, email, phone, notes, guests, checkIn, checkOut, originalQuotedTotal, agreedTotal} = command
  const nights = getBookedNights(checkIn, checkOut).length
  return {guestName: guestName.trim(), email: email.trim(), phone: phone.trim(), notes, guests,
    checkIn, checkOut, quotedTotal: originalQuotedTotal, agreedTotal, currency: 'ZAR', nights,
    source: 'manual', status: 'pending', createdAt}
}

function check(condition, message) {
  requireValid(condition, message, 'failed-precondition')
}

async function availability(tx, db, stay) {
  const refs = getBookedNights(stay.checkIn, stay.checkOut).map(id => db.collection('publicAvailability').doc(id))
  return tx.getAll(...refs)
}

// Use the same night locks as confirmation. Reads participate in the write
// transaction so a cancellation or date change forces a fresh decision.
export async function checkRequestConflict(tx, db, request, expected) {
  const nights = await availability(tx, db, request)
  const occupied = nights.find(night => night.exists)
  if (!expected) {
    check(!occupied, 'Dates no longer available. No payment recorded.')
    return
  }
  const owner = occupied?.data()
  if (owner?.status==='blocked' && owner.blockId) {
    const block=(await tx.get(db.doc('dateBlocks/'+owner.blockId))).data()
    check(block && block.checkIn<=occupied.id && occupied.id<block.checkOut,'Block changed. Refresh availability.')
    return
  }
  check(owner?.status === 'confirmed' && owner.bookingId, 'Conflict changed. Review availability before declining.')
  const stay = (await tx.get(db.collection('bookings').doc(owner.bookingId))).data()
  check(stay?.status === 'confirmed' && stay.checkIn <= occupied.id && occupied.id < stay.checkOut,
    'Conflict changed. Review availability before declining.')
}

export async function confirm(tx, db, snapshot, account, current, command, audit, newRequest = null) {
  const request = newRequest ?? snapshot.data()
  const authorised = newRequest && command.type === 'manual' && command.belowApproved === true
  check(request.status === 'pending' && !current.bookingId, 'Already processed')
  check(current.agreedTotalCents === 0 ? command.complimentary === true
    : !command.complimentary && (current.totalPaidCents === current.agreedTotalCents ||
      remainingDeposit(current) === 0 || authorised), 'Required deposit has not been met')
  const nights = await availability(tx, db, request)
  check(nights.every(night => !night.exists), newRequest ? 'Dates no longer available. No booking or payment saved.' : command.confirmBooking
    ? 'Dates no longer available. No payment recorded. Arrange alternative dates or decline this request.'
    : 'Dates no longer available. Payment remains recorded.')
  const booking = db.collection('bookings').doc()
  const {guestName, email, phone, guests, checkIn, checkOut, notes} = request
  await schedule(tx,db,account,current,request,booking.id,command.operationId,audit,'confirm',null,newRequest ? current : null)
  tx.create(booking, {...(db.databaseId === 'owner-review' ? {ownerReview:true} : {}),guestName, email, phone, guests, checkIn, checkOut, notes,
    status: 'confirmed', source: request.source === 'manual' ? 'manual' : 'request',
    requestId: snapshot.id, accountId: account.id, originalQuotedTotal: request.quotedTotal ?? null,
    agreedTotal: current.agreedTotalCents / 100, currency: 'ZAR',
    createdAt: audit.recordedAt, confirmedBy: audit.actorUid, complimentary: command.complimentary === true})
  for (const night of nights) tx.create(night.ref, {bookingId: booking.id, status: 'confirmed'})
  const accepted = {status: 'accepted', bookingId: booking.id, accountId: account.id}
  if (newRequest) tx.create(snapshot.ref, {...request, ...accepted})
  else tx.update(snapshot.ref, accepted)
  tx.update(account, {bookingId: booking.id, updatedAt: audit.recordedAt})
  return {bookingId: booking.id}
}

// Read ownership before scheduling a document, then apply all writes together.
export async function prepareCancellation(tx, db, snapshot, account, current, audit) {
  const booking = snapshot.data()
  check(booking.status === 'confirmed', 'Reservation is no longer active')
  const nights = await availability(tx, db, booking)
  check(nights.every(n => (!n.exists && !current) ||
    (n.data()?.bookingId === snapshot.id && n.data()?.status === 'confirmed')),
  'Calendar ownership mismatch. Nothing was released.')
  const changes = {status: 'cancelled', cancelledBy: audit.actorUid, cancelledAt: audit.recordedAt}
  let request
  if (booking.requestId) {
    request = await tx.get(db.collection('bookingRequests').doc(booking.requestId))
    check(request.data()?.bookingId === snapshot.id && request.data().status === 'accepted',
      'Original request mismatch')
  }
  return () => {
    if (request) tx.update(request.ref, changes)
    for (const night of nights) if (night.exists) tx.delete(night.ref)
    tx.update(snapshot.ref, changes)
    if (current) tx.update(account, {cancelledAt: audit.recordedAt})
    return {cancelled: true}
  }
}

export async function editBooking(tx,db,snapshot,account,current,command,audit) {
  const stay = snapshot.data()
  const {operationId,editRevision,revision,adjustment,checkIn,checkOut,guests,notes} = command
  check(stay.status === 'confirmed' && !current?.cancelledAt, 'Only confirmed bookings can be edited.')
  check((stay.editRevision ?? null) === editRevision && (current?.revision ?? null) === revision &&
    (stay.financeRevision == null || stay.financeRevision === revision), 'Booking or payments changed. Reopen the editor.')
  const details = {guestName:command.guestName.trim(),email:command.email.trim(),phone:command.phone.trim(),
    notes,guests,checkIn,checkOut}
  requireValid(!details.email || details.email === stay.email || mailbox(details.email),'Invalid contact email.')
  const next = new Set(getBookedNights(checkIn,checkOut))
  const changes = {...details,editRevision:operationId}
  const ledger = {revision:operationId,editRevision:operationId,updatedAt:audit.recordedAt}
  if (current) {
    changes.financeRevision = operationId
    // Keep an independently supplied billing identity separate from guest details.
    if (current.customer) {
      const customer = {...current.customer}
      if (customer.name === stay.guestName) customer.name = details.guestName
      if (customer.email === (stay.email ?? '')) customer.email = details.email
      ledger.customer = customer
    }
  }
  if (adjustment) {
    check(current?.currency === 'ZAR' && (stay.currency == null || stay.currency === 'ZAR'),
      'Reconcile the original ZAR agreement before adjusting it.')
    const {baseCents,unit,value,zeroApproved} = adjustment
    const revised = revisedTerms(current,baseCents,unit,value)
    check(zeroApproved === revised.zeroApproved,'Explicit zero-deposit approval required.')
    Object.assign(ledger,revised)
    if (revised.agreedTotalCents !== current.agreedTotalCents) {
      changes.agreedTotal = revised.agreedTotalCents / 100
    }
  }

  let nights = []
  if (stay.checkIn !== checkIn || stay.checkOut !== checkOut) {
    const old = new Set(getBookedNights(stay.checkIn,stay.checkOut))
    const days = [...new Set([...old,...next])]
    nights = await tx.getAll(...days.map(day=>db.doc('publicAvailability/'+day)))
    check(nights.every(n=>old.has(n.id)
      ? (!n.exists || (n.data().bookingId === snapshot.id && n.data().status === 'confirmed'))
      : !n.exists),'Calendar conflict. No dates were changed.')
    // Older confirmed stays may predate the public night index.
    const stays = await tx.get(db.collection('bookings').where('checkIn','<',checkOut))
    check(!stays.docs.some(doc=>doc.id !== snapshot.id && doc.data().status === 'confirmed' &&
      doc.data().checkOut > checkIn),'Dates overlap another confirmed booking.')
  }
  if (adjustment && current.reference) {
    await schedule(tx,db,account,{...current,...ledger},{...stay,...details},snapshot.id,operationId,audit,'editBooking',current)
  }
  if (nights.length) {
    for (const n of nights) {
      if (!next.has(n.id) && n.exists) tx.delete(n.ref)
      if (next.has(n.id) && !n.exists) tx.create(n.ref,{bookingId:snapshot.id,status:'confirmed'})
    }
    if ('nights' in stay) changes.nights = next.size
  }

  const before = (record,patch) => Object.fromEntries(Object.keys(patch).map(key=>[key,record[key] ?? null]))
  tx.create(snapshot.ref.collection('edits').doc(operationId),{
    ...audit,operationId,reason:adjustment?.reason.trim() ?? '',
    before:before(stay,changes),after:changes,
    ...(current ? {accountId:account.id,financialBefore:before(current,ledger),financialAfter:ledger} : {})
  })
  tx.update(snapshot.ref,changes)
  if (current) tx.update(account,ledger)
  return {bookingId:snapshot.id,editRevision:operationId}
}
