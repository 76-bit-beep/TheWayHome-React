import {zar} from '../utils/zar.js'
import {useEffect, useState} from 'react'
import {finance} from '../utils/adminFinance.js'
import {position} from '../../functions/deposit.js'

const labels = {
  waiting: 'Awaiting deposit', partial: 'Partial deposit received',
  met: 'Deposit paid – awaiting full payment', full: 'Full payment received',
  free: 'Complimentary booking', unknown: 'Payment history unknown',
  unset: 'Deposit requirement unset'
}

export function Status({account}) {
  const state = position(account)
  return <span className={'finance-state ' + state}>
    {account.zeroApproved && !account.totalPaidCents ? 'Deposit waived – awaiting full payment' : labels[state]}
    {account.outstandingCents > 0 &&
      <strong> · {zar(account.outstandingCents)} outstanding</strong>}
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
  return view.data ? <Status account={view.data} />
    : <span>Payments unavailable</span>
}
