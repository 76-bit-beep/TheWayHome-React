// Percentages use basis points. Money uses cents. The maximum product is
// 1,500,000,000 * 10,000, safely below Number.MAX_SAFE_INTEGER.
export const defaultDepositBps = 5000

export function requirement(total, unit, value) {
  if (!Number.isSafeInteger(total) || total < 0 || total > 1500000000 ||
      !Number.isSafeInteger(value) || value < 0) return null
  if (unit === 'percentage' && value <= 10000) {
    return {requiredDepositCents: Math.floor((total * value + 5000) / 10000), depositBps: value}
  }
  if (unit === 'amount' && value <= total) {
    return {requiredDepositCents: value,
      depositBps: total ? Math.floor((value * 10000 + Math.floor(total / 2)) / total) : 0}
  }
  return null
}

export function remainingDeposit(account) {
  const {requiredDepositCents: due, totalPaidCents: paid, agreedTotalCents: total} = account
  if (!Number.isSafeInteger(due) || due < 0 || due > total ||
      (total > 0 && due === 0 && account.zeroApproved !== true)) return null
  return Math.max(0, due - paid)
}

export function position(account) {
  if (!account || account.paymentStatus === 'unknown') return 'unknown'
  if (account.agreedTotalCents === 0) return 'free'
  if (account.outstandingCents === 0) return 'full'
  const remaining = remainingDeposit(account)
  if (remaining === 0) return 'met'
  if (account.totalPaidCents > 0) return remaining === null ? 'unset' : 'partial'
  return 'waiting'
}
