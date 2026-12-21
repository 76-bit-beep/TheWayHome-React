import {zar} from '../utils/zar.js'
import {position} from '../../functions/deposit.js'

const labels = {
  waiting: 'Awaiting deposit', partial: 'Partial deposit received',
  met: 'Deposit paid – awaiting full payment', full: 'Full payment received',
  free: 'Complimentary booking', unknown: 'Payment status unknown',
  unset: 'Deposit requirement unset'
}

export default function FinancialStatus({account, archived, conflict, compact = false}) {
  if (account === undefined) return <span>Checking payments…</span>
  if (!account) return <span>Payments unavailable</span>
  if (conflict) return <span className="finance-state">
    {account.totalPaidCents > 0 ? zar(account.totalPaidCents)+' refundable'
      : account.totalRefundedCents > 0 ? 'Fully refunded' : 'No payment received'}
  </span>
  const state = position(account)
  if (archived && state !== 'unknown') return <span className="finance-state unknown">
    {account.totalRefundedCents>0 ? (account.totalPaidCents?'Partially Refunded':'Fully Refunded')
      : account.totalPaidCents?'Payment Retained':'No payment received'} ·{' '}
    {zar(account.totalPaidCents)} retained{account.totalRefundedCents > 0 && ' · ' + zar(account.totalRefundedCents) + ' refunded'}
  </span>
  const label = account.belowDepositAuthorised && ['waiting','partial'].includes(state)
    ? 'Reduced deposit authorised' : account.requiredDepositCents == null && account.outstandingCents > 0
    ? (account.totalPaidCents ? 'Partially paid' : 'Unpaid') : labels[state]
  return <span className={'finance-state ' + state}>
    {account.totalRefundedCents && !account.totalPaidCents ? 'Fully refunded' : account.zeroApproved && !account.totalPaidCents ? 'Deposit waived – awaiting full payment' : label}
    {!compact && account.outstandingCents > 0 &&
      <strong> · {zar(account.outstandingCents)} outstanding{account.overdue && <span className="overdue"> · Overdue</span>}</strong>}
  </span>
}
