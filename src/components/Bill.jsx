import {zar} from '../utils/zar.js'
import './Bill.css'

export function Line({label, cents, tone = '', note}) {
  return <div className={'bill-line ' + tone}>
    <dt><span>{label}</span>{note && <small>{note}</small>}</dt>
    <dd>{zar(cents)}</dd>
  </div>
}

const dates = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC'
})

export default function Bill({snapshot, account, history, archived = false, deposit = true, depositMet = false}) {
  if (!snapshot && !account) return <p role="alert">Check the price and VAT percentage.</p>
  const gross = account?.agreedTotalCents ?? snapshot.grossCents
  const {requiredDepositCents: required, depositBps} = account ?? snapshot
  const settled = !archived && account?.outstandingCents === 0
  const refunded = account?.totalRefundedCents ?? 0
  const receipts = account?.totalReceivedCents ?? account?.totalPaidCents
  return <div className="bill" aria-live="polite">
    {!snapshot && <div>Historical VAT treatment unknown.</div>}
    <dl>
      {snapshot && <Line label={snapshot.enabled ? 'Accommodation excluding VAT' : 'Accommodation'}
        cents={snapshot.netCents} />}
      {snapshot?.enabled && <Line label={'VAT (' + snapshot.bps / 100 + '%)'} cents={snapshot.vatCents} />}
      <Line label="Total booking price" cents={gross} tone="bill-total" />
      {deposit && required != null && required > 0 &&
        <Line label={'Required deposit' + (depositBps == null ? '' : ' (' + depositBps / 100 + '%)')}
          cents={required} note={depositMet && !archived && !settled ? 'Received ✓' : null}
          tone={depositMet ? 'bill-paid' : ''} />}
      {!account && deposit && required != null && gross > 0 &&
        <Line label="Balance after deposit" cents={gross - required} tone="bill-balance" />}
    </dl>
    {gross === 0 ? <strong>Complimentary booking</strong>
      : deposit && required === 0 ? <div>{account?.zeroApproved ? 'Deposit waived' : 'Zero deposit requires approval'}</div>
      : deposit && required == null && <div>Deposit requirement unset</div>}
    {!!history?.length && <>
      <h4>{refunded ? 'Payments and refunds' : 'Payments received'}</h4>
      <dl className="payment-breakdown">
        {history.map(item => <Line key={item.id} cents={item.amountCents}
          label={item.label + (item.reversed ? ' (reversed)' : '')}
          tone={item.reversed || item.amountCents < 0 ? 'bill-corrected' : 'bill-paid'}
          note={(item.day ? dates.format(new Date(item.day)) : 'Date unknown') + ' · ' + (item.method || item.reason || 'Method unknown')} />)}
      </dl>
    </>}
    {account && <dl className="bill-settlement">
      <Line label="Total received" cents={receipts} tone={receipts ? 'bill-paid' : ''} />
      {(archived || refunded > 0) && <>
        <Line label="Total refunded" cents={refunded} tone="bill-corrected" />
        <Line label="Net amount retained" cents={account.totalPaidCents} tone={archived ? 'bill-total' : ''} />
      </>}
      {!archived && <Line label="Outstanding balance" cents={account.outstandingCents}
        tone={'bill-total ' + (settled ? 'bill-paid' : 'bill-due')} />}
    </dl>}
    {settled && gross > 0 && <strong className="bill-paid">Full payment received ✓</strong>}
  </div>
}
