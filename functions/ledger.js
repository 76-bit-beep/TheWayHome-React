// Pure ZAR ledger. Amounts cross the API as decimal strings, never floats.
export class LedgerError extends Error {
  constructor(code, message) {
    super(message)
    this.code = code
  }
}

export function requireValid(condition, message, code = 'invalid-argument') {
  if (!condition) throw new LedgerError(code, message)
}

export function cents(amount) {
  requireValid(typeof amount === 'string' && /^(0|[1-9]\d{0,7})(\.\d{1,2})?$/.test(amount),
    'Use a positive decimal ZAR amount with at most two decimal places')
  const [whole, fraction = ''] = amount.split('.')
  const value = Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
  requireValid(value > 0 && value <= 1500000000, 'Amount outside supported range')
  return value
}

export function agreedCents(rand) {
  requireValid(Number.isInteger(rand) && rand >= 0 && rand <= 15000000,
    'An agreed whole-rand price is required')
  return rand * 100
}

export function summarize(agreedTotalCents, totalPaidCents, depositCents) {
  requireValid([agreedTotalCents, totalPaidCents, depositCents].every(Number.isSafeInteger)
    && depositCents >= 0 && depositCents <= totalPaidCents
    && totalPaidCents <= agreedTotalCents && agreedTotalCents <= 1500000000,
  'Invalid balance or overpayment', 'failed-precondition')
  const outstandingCents = agreedTotalCents - totalPaidCents
  const paymentStatus = agreedTotalCents === 0 ? 'complimentary'
    : totalPaidCents === 0 ? 'unpaid' : outstandingCents === 0 ? 'paid' : 'partially_paid'
  return {agreedTotalCents, totalPaidCents, outstandingCents, depositCents, paymentStatus}
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
export const validId = id => typeof id === 'string' && uuid.test(id)
const validText = value => typeof value === 'string' && value.trim().length && value.length <= 250

export function validate(data) {
  requireValid(data && typeof data === 'object' && !Array.isArray(data), 'Expected an operation')
  const {source, sourceId, operationId, type} = data
  requireValid(['bookings', 'bookingRequests'].includes(source)
    && typeof sourceId === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(sourceId)
    && validId(operationId), 'Invalid source or operation ID')
  const fields = ['source', 'sourceId', 'operationId', 'type']
  if (type === 'manual' || type === 'configure') {
    fields.push('unit', 'value', 'zeroApproved', 'reason')
    requireValid(typeof data.zeroApproved === 'boolean' && typeof data.reason === 'string'
      && data.reason.length <= 250, 'Invalid deposit approval')
  }
  if (type === 'manual') {
    fields.push('complimentary', 'version', 'method')
    requireValid(data.complimentary === (data.agreedTotal === 0), 'Explicit complimentary approval required')
    fields.push('guestName', 'email', 'phone', 'notes', 'guests', 'checkIn', 'checkOut',
      'agreedTotal', 'originalQuotedTotal')
    requireValid(source === 'bookingRequests' && sourceId === operationId
      && Number.isInteger(data.guests) && data.guests >= 1 && data.guests <= 5
      && validText(data.guestName), 'Invalid manual request')
    for (const [key, max] of Object.entries({guestName:120, email:254, phone:40, notes:2000})) {
      requireValid(typeof data[key] === 'string' && data[key].length <= max, 'Invalid guest details')
    }
    agreedCents(data.agreedTotal)
    agreedCents(data.originalQuotedTotal)
  } else if (type === 'confirm') {
    fields.push('complimentary')
    requireValid(typeof data.complimentary === 'boolean', 'Explicit approval required')
  } else if (['overview', 'inspect', 'cancel', 'decline'].includes(type)) {
    // No client-supplied financial fields.
  } else if (type === 'configure') {
    fields.push('revision')
    requireValid(data.revision === null || validId(data.revision), 'Invalid revision')
  } else if (type === 'amendVat') {
    fields.push('method','reason','revision')
    requireValid(validText(data.reason) && validId(data.revision), 'Audit reason and revision required')
  } else if (type === 'open') {
    fields.push('agreedTotal','method')
    agreedCents(data.agreedTotal)
  } else if (type === 'payment') {
    if (data.confirmBooking !== undefined) {
      fields.push('confirmBooking')
      requireValid(data.confirmBooking === true && source === 'bookingRequests'
        && ['deposit', 'full'].includes(data.shortcut), 'Invalid combined payment')
    }
    fields.push('shortcut', 'amount', 'reference', 'method', 'receivedOn')
    requireValid(data.shortcut === undefined || ['deposit', 'full'].includes(data.shortcut), 'Invalid shortcut')
    cents(data.amount)
    requireValid(validText(data.reference) && validText(data.method), 'Method and reference required')
    const date = data.receivedOn
    requireValid(typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)
      && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().startsWith(date)
      && date <= new Date(Date.now() + 7200000).toISOString().slice(0, 10),
    'Invalid receipt date')
  } else {
    fields.push('reverses', 'reason')
    requireValid(type === 'reversal' && validId(data.reverses) && validText(data.reason),
      'A reversal requires a payment ID and reason')
  }
  requireValid(Object.keys(data).every(key => fields.includes(key)), 'Unexpected fields')
}

export function post(account, operation, original) {
  const {agreedTotalCents, totalPaidCents, depositCents} = account
  const prior = summarize(agreedTotalCents, totalPaidCents, depositCents)
  requireValid(account.currency === 'ZAR' && prior.paymentStatus === account.paymentStatus
    && prior.outstandingCents === account.outstandingCents, 'Inconsistent account', 'failed-precondition')
  let amountCents, depositChange
  if (operation.type === 'reversal') {
    requireValid(original?.type === 'payment' && Number.isSafeInteger(original.amountCents)
      && original.amountCents > 0, 'Original payment required', 'failed-precondition')
    amountCents = -original.amountCents
    depositChange = -original.depositChange
  } else {
    requireValid(operation.type === 'payment', 'Expected payment')
    amountCents = cents(operation.amount)
    // A final settlement is not a separate deposit receipt.
    const available = account.requiredDepositCents == null
      ? (totalPaidCents ? 0 : amountCents) : Math.max(0, account.requiredDepositCents - totalPaidCents)
    depositChange = operation.shortcut === 'deposit' || (!account.bookingId && totalPaidCents + amountCents < agreedTotalCents)
      ? Math.min(amountCents, available) : 0
  }
  const summary = summarize(agreedTotalCents, totalPaidCents + amountCents, depositCents + depositChange)
  return {summary, amountCents, depositChange}
}
