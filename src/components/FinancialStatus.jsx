import {zar} from '../utils/zar.js'
import {useEffect, useState} from 'react'
import {finance} from '../utils/adminFinance.js'
import {position} from '../../functions/deposit.js'

const labels = {
  waiting: 'Awaiting deposit', partial: 'Partial deposit received',
  met: 'Deposit paid – awaiting full payment', full: 'Full payment received',
  free: 'Complimentary booking', unknown: 'Payment status unknown',
  unset: 'Deposit requirement unset'
}

export function Status({account, archived}) {
  const state = position(account)
  if (archived && state !== 'unknown') return <span className="finance-state unknown">
    {zar(account.totalPaidCents)} retained{account.totalRefundedCents > 0 && ' · ' + zar(account.totalRefundedCents) + ' refunded'}
  </span>
  const label = account.requiredDepositCents == null && account.outstandingCents > 0
    ? (account.totalPaidCents ? 'Partially paid' : 'Unpaid') : labels[state]
  return <span className={'finance-state ' + state}>
    {account.totalRefundedCents && !account.totalPaidCents ? 'Fully refunded' : account.zeroApproved && !account.totalPaidCents ? 'Deposit waived – awaiting full payment' : label}
    {account.outstandingCents > 0 &&
      <strong> · {zar(account.outstandingCents)} outstanding{account.overdue && <span className="overdue"> · Overdue</span>}</strong>}
  </span>
}

export default function FinancialStatus({booking, setBalances}) {
  const source = booking.status === 'pending' ? 'bookingRequests' : 'bookings'
  const sourceId = booking.id
  const [view, setView] = useState(null)
  const revision = booking.financeRevision
  useEffect(() => {
    let active = true
    function update(data) {
      if (!active) return
      setView({data, revision})
      setBalances?.(previous => ({...previous, [source + sourceId]: {
        revision, due: !data || data.paymentStatus === 'unknown' ? null
          : data.paymentStatus === 'unpaid' || data.outstandingCents > 0
      }}))
    }
    finance({type: 'overview', source, sourceId})
      .then(update).catch(() => update(null))
    return () => { active = false }
  }, [source, sourceId, revision, setBalances])
  if (!view || view.revision !== revision) return <span>Checking payments…</span>
  return view.data ? <Status account={view.data} archived={booking.status === 'cancelled'} />
    : <span>Payments unavailable</span>
}
