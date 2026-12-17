import {requirement} from './deposit.js'
import {terms} from './pricing.js'
import {requireValid, summarize} from './ledger.js'

// The editor and the transaction calculate from the saved agreement, never today's rates.
export function revisedTerms(account, baseCents, unit, value) {
  const prior = account.agreement
  const priorTotal = account.agreedTotalCents
  requireValid(Number.isSafeInteger(baseCents) && baseCents > 0 && priorTotal > 0,
    'Complimentary conversions are not supported.')
  const previous = summarize(priorTotal,account.totalPaidCents,account.depositCents)
  requireValid(previous.outstandingCents === account.outstandingCents &&
    previous.paymentStatus === account.paymentStatus, 'Inconsistent account. Review payments first.')
  const price = prior ? terms(baseCents / 100, prior, prior.version) : null
  requireValid(!prior || (price && prior.grossCents === priorTotal), 'Check the whole-rand base price and VAT agreement.')
  const total = price?.grossCents ?? baseCents
  requireValid(total >= account.totalPaidCents, 'Price is below retained payments. Resolve the refund or correction first.')
  const summary = summarize(total,account.totalPaidCents,account.depositCents)
  const deposit = unit === null && value === null && account.requiredDepositCents == null
    ? {} : requirement(total,unit,value)
  requireValid(deposit,'Use 0 to 100% or an amount within the revised price.')
  return {...summary,...deposit,depositUnit:unit,zeroApproved:deposit.requiredDepositCents === 0,
    ...(prior ? {agreement:{...prior,...price,...deposit}} : {})}
}
