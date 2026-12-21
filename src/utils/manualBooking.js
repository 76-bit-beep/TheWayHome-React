import {terms} from '../../functions/pricing.js'
import {requirement} from '../../functions/deposit.js'
import {hundredths} from './depositInput.js'

// The owner enters the final guest price. The service accepts a whole-rand
// base, so only submit prices that its own VAT calculation reproduces exactly.
export function manualAmounts(snapshot, price, paid, defaultBps) {
  const total = hundredths(price)
  const received = hundredths(paid)
  const exclusive = snapshot.enabled && snapshot.method === 'exclusive'
  const base = exclusive ? Math.round(total * 100 / (10000 + snapshot.bps)) : total / 100
  const agreement = terms(base, snapshot, snapshot.version)
  if (total == null || !agreement || agreement.grossCents !== total) {
    return {error: exclusive
      ? 'Enter a total that includes VAT on a whole-rand base, or restore the standard price.'
      : 'Use a whole-rand agreed price from R0 to R15,000,000.'}
  }
  if (received == null || received > total) {
    return {error: 'Enter a deposit from zero to the agreed price, with up to two decimal places.'}
  }
  const value = total === 0 ? 0 : defaultBps
  const deposit = requirement(total, 'percentage', value)
  if (!deposit || (total > 0 && !deposit.requiredDepositCents)) {
    return {error: 'The required deposit is invalid. Check the saved deposit settings.'}
  }
  const required = deposit.requiredDepositCents
  return {agreement, base, total, received, required, value,
    percent: total ? Math.round(received * 1000 / total) / 10 : 0,
    outstanding: total - received}
}
