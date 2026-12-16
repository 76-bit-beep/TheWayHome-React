import {preferences,settings as businessSettings} from './business.js'
import {FieldValue} from 'firebase-admin/firestore'
import {isDeepStrictEqual} from 'node:util'
import {validId, requireValid} from './ledger.js'
import {quotation, validateRates, defaultVat, validVat} from './pricing.js'
import {getBookedNights} from './reservations.js'

export async function authoritativeQuote(db, tx, data) {
  const settings = (await tx.get(db.doc('pricingSettings/default'))).data()
  const seasons = await tx.get(db.collection('seasonalPricing'))
  try {
    return quotation(data.checkIn, data.checkOut, data.guests, settings, seasons.docs.map(doc => doc.data()))
  } catch {
    requireValid(false, 'Unable to verify current pricing or dates.', 'failed-precondition')
  }
}

export function submitRequest(db, data) {
  const {operationId, guestName, email, phone, notes, guests, checkIn, checkOut, snapshot} = data
  const guest = {guestName, email, phone, notes, guests, checkIn, checkOut}
  requireValid(validId(operationId) && isDeepStrictEqual(data, {type:'request', operationId, ...guest, snapshot})
    && Number.isInteger(guests) && guests >= 1 && guests <= 5, 'Invalid request')
  for (const [field, max] of Object.entries({guestName:100, email:254, phone:30, notes:1000})) {
    requireValid(typeof guest[field] === 'string' && guest[field].length <= max &&
      (field === 'notes' || guest[field].trim()), 'Invalid guest details')
  }
  const nights = getBookedNights(checkIn, checkOut)
  return db.runTransaction(async tx => {
    const price = await authoritativeQuote(db, tx, data)
    requireValid(isDeepStrictEqual(snapshot, price.snapshot), 'Pricing changed. Review the revised quotation.', 'failed-precondition')
    const availability = await tx.getAll(...nights.map(day => db.doc('publicAvailability/' + day)))
    requireValid(availability.every(doc => !doc.exists), 'Dates no longer available', 'failed-precondition')
    const paymentTerms = await preferences(tx,db,checkIn)
    tx.create(db.doc('bookingRequests/' + operationId), {...guest, ...(db.databaseId === 'owner-review' ? {ownerReview:true} : {}), paymentTerms, status:'pending', createdAt:FieldValue.serverTimestamp(),
      quotedTotal:snapshot.grossCents / 100, quotation:snapshot, priceBreakdown:price.breakdown,
      currency:'ZAR', nights:price.nights, minimumStay:price.minimumStay})
    return {requestId:operationId}
  })
}

export function changePricing(db, command, actorUid) {
  const {type, operationId, version, id, period, rate} = command
  requireValid(validId(operationId), 'Invalid operation')
  const config = db.doc('pricingSettings/default')
  const business = db.doc('privateBusiness/vat')
  const audit = db.doc('pricingHistory/' + operationId)
  return db.runTransaction(async tx => {
    const previous = (await tx.get(config)).data()
    const privateData = (await tx.get(business)).data()
    let registration = privateData?.registration ?? ''
    if (type === 'readVat') return {registration, version:previous?.version ?? null}
    const receipt = (await tx.get(audit)).data()
    if (receipt) {
      requireValid(receipt.actorUid === actorUid && isDeepStrictEqual(receipt.command, command), 'Operation already used')
      return {version:operationId}
    }
    requireValid((previous?.version ?? null) === version, 'Pricing changed. Reload before editing.', 'failed-precondition')
    requireValid(previous || type === 'standard', 'Save the standard price first.')
    const settings = {depositBps:(await businessSettings(tx,db)).depositBps,currency:'ZAR', minimumStay:1, version:operationId,
      nightlyRate:type === 'standard' ? rate : previous.nightlyRate, vat:previous?.vat ?? defaultVat}
    let beforePeriod = null
    if (type === 'vat') {
      const {enabled, bps, method} = command
      settings.vat = {enabled, bps, method}
      registration = command.registration
      requireValid(validVat(settings.vat) && typeof registration === 'string'
        && ((!enabled && !registration) || /^4\d{9}$/.test(registration))
        && (!enabled || command.approved === true), 'Check VAT registration, percentage and explicit approval.')
      tx.set(business, {registration})
    } else if (type === 'period' || type === 'removePeriod') {
      requireValid((id === null && type === 'period') || (typeof id === 'string' && /^[\w-]{1,128}$/.test(id)), 'Invalid period ID')
      const ref = db.doc('seasonalPricing/' + (id || operationId))
      beforePeriod = (await tx.get(ref)).data() ?? null
      requireValid(id ? !!beforePeriod : !beforePeriod, 'Period changed')
      if (type === 'removePeriod') tx.delete(ref)
      else {
        requireValid(period && typeof period.name === 'string' && period.name.trim() && period.name.length <= 100
          && period.minimumStay === 1 && Object.keys(period).length === 5, 'Invalid period')
        const periods = await tx.get(db.collection('seasonalPricing'))
        const duration = item => Date.parse(item.endDate) - Date.parse(item.startDate)
        requireValid(!periods.docs.some(item => {
          const existing = item.data()
          return item.id !== id && period.startDate <= existing.endDate && period.endDate >= existing.startDate
            && duration(existing) === duration(period)
        }), 'Equally specific pricing periods cannot overlap.')
        tx.set(ref, period)
      }
    }
    try { validateRates(settings, type === 'period' ? [period] : []) }
    catch { requireValid(false, 'Invalid rate or period') }
    const effectiveAt = FieldValue.serverTimestamp()
    tx.set(config, {...settings, effectiveAt})
    tx.create(audit, {actorUid, command, previous:previous ?? null, beforePeriod, settings, registration, effectiveAt})
    return {version:operationId}
  })
}
