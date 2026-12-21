import EditBooking from './EditBooking.jsx'
import {BillingDetails} from './BusinessSettings.jsx'
import {Option, PaymentOptions} from './AdminAccordion.jsx'
import {Method} from './VatSettings.jsx'
import FinancialStatus from './FinancialStatus.jsx'
import {BookingInvoice} from './Invoices.jsx'
import Bill, {Line} from './Bill.jsx'
import {terms} from '../../functions/pricing.js'
import {paymentHistory} from '../utils/paymentHistory.js'
import ReconcilePayments from './ReconcilePayments.jsx'
import DepositControls, {ArchiveDialog, CancellationDialog, ConflictAction, RefundControl} from './DepositControls.jsx'
import {remainingDeposit, defaultDepositBps, requirement} from '../../functions/deposit.js'
import {useRef, useState} from 'react'
import {finance} from '../utils/adminFinance.js'
import {zar as money} from '../utils/zar.js'
import './PaymentPanel.css'


function PaymentSummary({account, archived, conflict}) {
  const {totalPaidCents, totalReceivedCents, totalRefundedCents, outstandingCents, requiredDepositCents} = account
  return <div className="bill payment-summary" aria-live="polite">
    <dl>
      <Line label="Total booking price" cents={account.agreedTotalCents} />
      <Line label="Payments received" cents={totalReceivedCents} tone="bill-paid" />
      {(archived || totalRefundedCents > 0) && <>
        <Line label="Total refunded" cents={totalRefundedCents} tone="bill-corrected" />
        {!conflict && <Line label="Net amount retained" cents={totalPaidCents} tone="bill-paid" />}
      </>}
      {conflict && <Line label="Remaining refundable amount" cents={totalPaidCents} tone="bill-total bill-corrected"/>}
      {!conflict && !archived && <Line label="Outstanding balance" cents={outstandingCents}
        tone={'bill-total ' + (outstandingCents ? 'bill-due' : 'bill-paid')} />}
    </dl>
    {!conflict && !archived && <>
      <FinancialStatus account={account} compact />
      {outstandingCents>0 && <small>
        {requiredDepositCents > 0 && 'Required deposit ' + money(requiredDepositCents)}
        {account.deadline && <span className={account.overdue?'overdue':''}>
          {requiredDepositCents>0 && ' · '}Balance due {account.deadline}{account.overdue && ' · Overdue'}
        </span>}
      </small>}
    </>}
  </div>
}

export default function PaymentPanel({booking, priceVerified, conflict, confirmationBlock, notify, account, refresh}) {
  const pending = booking.status === 'pending'
  const declined = booking.status === 'declined'
  const source = pending || declined ? 'bookingRequests' : 'bookings'
  const sourceId = booking.id
  const [editing,setEditing] = useState(null)
  const [cancelling,setCancelling] = useState(null)
  const [archivePrompt,setArchivePrompt]=useState(null)
  const [error, setError] = useState('')
  const [draftRevision, setDraftRevision] = useState()
  const dirty = draftRevision !== undefined && draftRevision === account?.revision
  const setDirty = value => setDraftRevision(value ? account.revision : undefined)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const lock = useRef(false)
  const [method, setMethod] = useState()
  const original = booking.quotation
  const [price, setPrice] = useState(String(original ? original.baseCents / 100 : booking.agreedTotal ?? booking.quotedTotal ?? ''))
  const proposal = original && terms(Number(price), original, original.version, method)
  const defaultBps=account?.defaultBps ?? booking.paymentTerms?.depositBps ?? defaultDepositBps
  const proposed = proposal && {...proposal,...requirement(proposal.grossCents,'percentage',proposal.grossCents?defaultBps:0)}

  function reload() {
    setError('')
    setDirty(false)
    refresh()
  }

  async function submit(command, success) {
    if (lock.current || (confirmationBlock && (command.confirmBooking || command.type === 'confirm'))) return
    lock.current = true
    setBusy(true)
    setMessage('')
    setError('')
    try {
      const result = await finance({source, sourceId, ...command})
      if (command.cancel || command.decline || command.confirmBooking || ['confirm', 'cancel', 'decline','archive','restore'].includes(command.type)) notify(success, result.bookingId)
      else {
        setDirty(false)
        setMessage(success)
      }
      return true
    } catch (err) {
      const failure = command.type === 'refund'
        ? err.message + ' Check Payment History. If the refund is missing, retry recording it. Do not transfer the money again.'
        : err.message
      setError(failure)
      if (command.decline) notify(failure)
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  const opened = account?.agreedTotalCents !== undefined
  const free = account?.paymentStatus === 'complimentary'
  const archived = booking.archived || declined || booking.status === 'cancelled'
  const due = opened ? remainingDeposit(account) : null
  const agreement = account?.agreement
  const alternative = agreement?.method === 'exclusive' ? 'inclusive' : 'exclusive'
  const revised = agreement?.enabled && terms(agreement.baseCents / 100, agreement, agreement.version, alternative)
  const primary = <>
    {pending && !conflict && opened && (free || !account.outstandingCents || due === 0) &&
      <button type="button" disabled={dirty || !priceVerified || !!confirmationBlock}
        onClick={() => {
          if (window.confirm(free ? 'Explicitly approve complimentary accommodation and block these dates?'
            : 'Confirm this reservation and block the selected dates?')) {
            submit({type: 'confirm', complimentary: free}, 'Reservation confirmed.')
          }
        }}>{free ? 'Approve complimentary stay' : 'Confirm reservation'}</button>}
    {account && <BookingInvoice key={account.revision} booking={booking} account={account} />}
  </>
  const audit = <>
    {pending && !conflict && account?.deadline && <BillingDetails key={'billing-'+account.revision} account={account} submit={submit}/>}
    {pending && !conflict && !account?.history?.length && revised && <Option title="Adjust VAT Pricing Method">
      <p>Base price {money(agreement.baseCents)} · VAT {agreement.method}</p>
      <form onSubmit={event => {
        event.preventDefault()
        const reason = new FormData(event.currentTarget).get('reason')
        if (window.confirm('Change the agreed total to ' + money(revised.grossCents) + '?')) {
          submit({type:'amendVat', method:alternative, reason, revision:account.revision}, 'VAT method updated.')
        }
      }}>
        <label>Reason for VAT method change<input required maxLength={250} name="reason" /></label>
        <button disabled={dirty}>Switch to VAT {alternative} · {money(revised.grossCents)}</button>
      </form>
    </Option>}
    {!pending && !declined && !booking.archived && opened && (!archived || account.totalPaidCents > 0) &&
      <RefundControl key={account.revision} account={account} submit={submit} busy={busy} error={error} dirty={dirty} />}
    <Option title="Payment History">
      {account?.reconciliation && <p>Reconciled by {account.reconciliation.actorUid}
        {' · '}{new Date(account.reconciliation.recordedAt).toLocaleString('en-ZA',{timeZone:'Africa/Johannesburg'})}
        <br />{account.reconciliation.notes}</p>}
      {agreement?.enabled && <p>Base price {money(agreement.baseCents)} · VAT {agreement.method}</p>}
      <button type="button" className="secondary" onClick={reload}>Refresh History</button>
      {!account?.history?.length && <p>No recorded transactions.</p>}
      <div className="payment-breakdown">
      {account && paymentHistory(account).map(entry => <p key={entry.id}>
        <strong>{entry.label}{entry.reversed && ' (reversed)'}</strong> · {entry.day || 'Date unknown'} · {entry.method || (entry.reverses ? 'Correction' : 'Method unknown')}
        <br />Recorded{' '}
        {new Date(entry.date).toLocaleString('en-ZA', {timeZone: 'Africa/Johannesburg'})}
        {' · '}{entry.reference || 'No reference'} · {money(entry.amountCents)}
        {entry.reason && <><br />{entry.reason}</>}
        {entry.type === 'refund' && <><br />Recorded by {entry.actorUid}</>}
      </p>)}
      </div>
      {!pending && !archived && account && paymentHistory(account).filter(entry =>
        entry.type === 'payment' && !entry.reversed && !entry.historical && account.totalPaidCents > entry.amountCents
      ).map(entry => <form key={entry.id} onSubmit={event => {
        event.preventDefault()
        const reason = new FormData(event.currentTarget).get('reason')
        if (window.confirm('Reverse ' + money(entry.amountCents) + ' recorded against ' + entry.reference + '? No money is transferred.')) {
          submit({type:'reversal',reverses:entry.id,reason},'Payment reversed.')
        }
      }}>
        <label>Correction reason for {entry.reference}<input name="reason" required maxLength={250}/></label>
        <button disabled={dirty} className="secondary">Reverse {money(entry.amountCents)}</button>
      </form>)}
    </Option>
  </>
  return <section className="payments billing-section" aria-label="Payments">
    <h3>Payments</h3>
    {error && <p role="alert">{error}</p>}
    {message && <p role="status">{message}</p>}
    {(busy || account === undefined) && <p role="status">{busy ? 'Saving…' : 'Loading payments…'}</p>}
    <fieldset disabled={busy || !!editing}>
      {account === null && <p role="alert">Could not check payments. <button type="button" onClick={reload}>Retry loading payments</button></p>}
      {account && <>
        {(conflict || declined) && <>
          {opened ? <PaymentSummary account={account} archived={declined} conflict={conflict}/> :
            <div className="bill payment-summary"><dl>
              {Number.isFinite(booking.quotedTotal) && <Line label="Total booking price" cents={Math.round(booking.quotedTotal*100)}/>}
              <Line label="Payments received" cents={0}/>
              {conflict && <Line label="Remaining refundable amount" cents={0} tone="bill-total"/>}
            </dl></div>}
          {conflict && <ConflictAction key={account.revision} account={account} submit={submit} busy={busy} error={error}/>}
          {primary}
          <PaymentOptions>{audit}</PaymentOptions>
        </>}
        {!conflict && !declined && <>
        {!pending && !opened && <>
          <p>Payment status unknown. Historical VAT treatment unknown.</p>
          {primary}
          {(booking.currency == null || booking.currency === 'ZAR') && !booking.financeRevision &&
            <PaymentOptions><ReconcilePayments booking={booking} submit={submit} /></PaymentOptions>}
        </>}
        {pending && !opened && <form className="agree-price" onSubmit={event => {
          event.preventDefault()
          if (window.confirm('Lock the agreed price at ' + money(proposed?.grossCents ?? Number(price) * 100) + '?')) {
            submit({type: 'open', agreedTotal: Number(price), ...(original ? {method:proposed.method} : {})}, 'Agreed price saved.')
          }
        }}>
          <label>Agreed base price (whole rand)
            <input type="number" min="0" max="15000000" step="1" required readOnly={!original && booking.agreedTotal != null}
              value={price} onChange={event => setPrice(event.target.value)} />
          </label>
          {original?.enabled && <PaymentOptions>
            <Option title="Adjust VAT Pricing Method">
              <Method value={method ?? original.method} onChange={setMethod} />
            </Option>
          </PaymentOptions>}
          {original && <Bill snapshot={proposed} />}
          {!original && <small>Historical VAT treatment unknown. Standard deposit {defaultBps / 100}%.</small>}
          <button disabled={!priceVerified || (!!original && !proposed)}>Save agreed price</button>
        </form>}
        {pending && !opened && primary}
        {opened && <>
          <PaymentSummary account={account} archived={archived} />
          {!archived && !free ? <DepositControls key={account.revision} account={account}
            pending={pending} confirmationBlock={confirmationBlock} priceVerified={priceVerified} primary={primary}
            setDirty={setDirty} submit={submit} busy={busy} error={error}>{audit}</DepositControls>
            : <>{primary}<PaymentOptions>{audit}</PaymentOptions></>}
        </>}
        {(booking.archived || account.archiveReady) && <button type="button" disabled={busy || dirty}
          onClick={()=>{setError('');setArchivePrompt({booking,account})}}>
          {booking.archived?'Restore Booking':'Archive Booking'}</button>}
        {!archived && <div className="cancel-area"><button type="button" className="danger" disabled={!!editing || (pending && account.totalPaidCents > 0)}
          onClick={() => {
            if (!pending) {
              setError('')
              setCancelling(account)
            } else if (window.confirm('Decline this request?')) {
              submit({type:'decline'}, 'Request declined.')
            }
          }}>{pending ? 'Decline request' : 'Cancel reservation'}</button>
          {!pending && !editing && <button type="button" disabled={busy || dirty}
            onClick={()=>{setMessage(''); setError(''); setEditing({booking,account})}}>Edit Booking</button>}
        </div>}
        </>}
      </>}
    </fieldset>
    {archivePrompt && <ArchiveDialog {...archivePrompt} submit={submit} busy={busy} error={error} close={()=>setArchivePrompt(null)}/>}
    {cancelling && <CancellationDialog account={cancelling} submit={submit}
      busy={busy} error={error} close={()=>setCancelling(null)}/>}
    <fieldset disabled={busy}>
      {editing && <EditBooking {...editing} submit={submit} close={()=>setEditing(null)}
        stale={!account || account.revision !== editing.account.revision ||
          booking.editRevision !== editing.booking.editRevision || booking.financeRevision !== editing.booking.financeRevision}/>}
    </fieldset>
  </section>
}
