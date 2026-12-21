import {datesOverlap} from './bookingAvailability.js'
import {getBookedNights} from './bookingDates.js'
import {paymentHistory} from './paymentHistory.js'

export const accountKey = booking =>
  (['pending','declined'].includes(booking.status) ? 'bookingRequests' : 'bookings') + booking.id

export function accountFor(booking, balances) {
  const view = balances[accountKey(booking)]
  return view?.revision === booking.financeRevision ? view?.data : undefined
}

export function awaitingPayment(booking, balances) {
  const account = accountFor(booking, balances)
  if (account === undefined) return undefined
  if (!account || account.paymentStatus === 'unknown') return null
  return account.paymentStatus === 'unpaid' || account.outstandingCents > 0
}

// Signed ledger entries already include corrections. Count the original receipt
// on its own date and the negative reversal on the SAST date it was posted.
export function monthlyReceipts(records, balances, month) {
  let total = 0
  const seen = new Set()
  for (const booking of records) {
    const key = booking.accountId ?? accountKey(booking)
    if (seen.has(key)) continue
    seen.add(key)
    const account = accountFor(booking, balances)
    if (!account || account.paymentStatus === 'unknown' || !Array.isArray(account.history)) return null
    // The posting timestamp is the transaction date only for reversals.
    // Never assign an undated opening balance or receipt to its import month.
    if (account.history.some(entry => entry.type === 'reversal'
      ? !Number.isFinite(Date.parse(entry.date))
      : !(entry.type === 'refund' ? entry.refundedOn : entry.receivedOn))) return null
    let retained = 0
    for (const entry of paymentHistory(account)) {
      if (!Number.isFinite(Date.parse(entry.day)) || new Date(entry.day).toISOString().slice(0,10) !== entry.day ||
        !Number.isSafeInteger(entry.amountCents)) return null
      retained += entry.amountCents
      if (entry.day.startsWith(month + '-')) total += entry.amountCents
    }
    // A quoted request without an agreement has no ledger yet.
    const quoted = booking.status === 'pending' && !booking.accountId && account.paymentStatus === 'unpaid'
    if (retained !== (quoted ? 0 : account.totalPaidCents)) return null
  }
  return total
}

export function businessOverview(bookings, pending, balances, today, offset) {
  const first = new Date(today.slice(0, 7) + '-01T00:00:00Z')
  first.setUTCMonth(first.getUTCMonth() + offset)
  const next = new Date(first)
  next.setUTCMonth(next.getUTCMonth() + 1)
  const start = first.toISOString().slice(0, 10)
  const end = next.toISOString().slice(0, 10)
  const days = (next - first) / 86400000
  const inMonth = stay => datesOverlap(stay.checkIn, stay.checkOut, start, end)
  const confirmed = bookings.filter(stay => stay.status === 'confirmed')
  const nights = new Set()
  const stays = confirmed.filter(inMonth)
  let outstanding = 0
  let invalidDates = false
  for (const stay of stays) {
    try {
      for (const day of getBookedNights(stay.checkIn, stay.checkOut)) {
        if (day >= start && day < end) nights.add(day)
      }
    } catch { invalidDates = true }
    const due = accountFor(stay, balances)?.outstandingCents
    if (!Number.isSafeInteger(due)) outstanding = null
    else if (outstanding !== null) outstanding += due
  }
  const records = [...bookings.filter(b => ['confirmed', 'cancelled'].includes(b.status) ||
    (b.status === 'declined' && b.accountId)), ...pending]
  return {
    month: first.toLocaleDateString('en-ZA', {month:'long', year:'numeric', timeZone:'UTC'}),
    tonight: confirmed.find(stay => stay.checkIn <= today && today < stay.checkOut),
    upcoming: confirmed.filter(stay => stay.checkIn > today).sort((a,b) => a.checkIn.localeCompare(b.checkIn))[0],
    confirmed: stays.length, pending: pending.filter(inMonth).length,
    nights: nights.size, available: days - nights.size, invalidDates,
    occupancy: Math.round(nights.size / days * 1000) / 10,
    outstanding, received: monthlyReceipts(records, balances, start.slice(0,7)),
    checking: records.some(booking => accountFor(booking, balances) === undefined),
  }
}
