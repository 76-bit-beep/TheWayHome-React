import EditBooking from './EditBooking.jsx'
import {BillingDetails} from './BusinessSettings.jsx'
import {Option, PaymentOptions} from './AdminAccordion.jsx'
import {Method} from './VatSettings.jsx'
import Bill from './Bill.jsx'
import {terms} from '../../functions/pricing.js'
import {paymentHistory} from '../utils/paymentHistory.js'
import ReconcilePayments from './ReconcilePayments.jsx'
import DepositControls, {RefundControl} from './DepositControls.jsx'
import {remainingDeposit, defaultDepositBps, requirement} from '../../functions/deposit.js'
import {useEffect, useRef, useState} from 'react'
import {finance} from '../utils/adminFinance.js'
import {zar as money} from '../utils/zar.js'
import './PaymentPanel.css'


export default function PaymentPanel({booking, priceVerified, notify}) {
  const pending = booking.status === 'pending'
  const source = pending ? 'bookingRequests' : 'bookings'
  const sourceId = booking.id
  const [editing,setEditing] = useState(null)
  const [account, setAccount] = useState(null)
  const [error, setError] = useState('')
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [version, refresh] = useState(0)
  const lock = useRef(false)
  const [method, setMethod] = useState()
  const original = booking.quotation
  const [price, setPrice] = useState(String(original ? original.baseCents / 100 : booking.agreedTotal ?? booking.quotedTotal ?? ''))
  const proposal = original && terms(Number(price), original, original.version, method)
  const defaultBps=account?.defaultBps ?? defaultDepositBps
  const proposed = proposal && {...proposal,...requirement(proposal.grossCents,'percentage',proposal.grossCents?defaultBps:0)}

  useEffect(() => {
    let active = true
    finance({source, sourceId, type: 'inspect'}).then(data => {
      if (active) {
        setAccount(data)
        setDirty(false)
      }
    }).catch(err => { if (active) setError(err.message) })
    return () => { active = false }
  }, [source, sourceId, version, booking.accountId, booking.financeRevision])

  function reload() {
    setError('')
    setDirty(false)
    setAccount(null)
    refresh(v => v + 1)
  }

  async function submit(command, success) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setMessage('')
    setError('')
    try {
      const result = await finance({source, sourceId, ...command})
      if (command.confirmBooking || ['confirm', 'cancel', 'decline'].includes(command.type)) notify(success, result.bookingId)
      else {
        setDirty(false)
        setMessage(success)
        reload()
      }
      return true
    } catch (err) {
      setError(err.message)
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  const opened = account?.agreedTotalCents !== undefined
  const free = account?.paymentStatus === 'complimentary'
  const archived = booking.status === 'cancelled'
  const due = opened ? remainingDeposit(account) : null
  const agreement = account?.agreement
  const alternative = agreement?.method === 'exclusive' ? 'inclusive' : 'exclusive'
  const revised = agreement?.enabled && terms(agreement.baseCents / 100, agreement, agreement.version, alternative)
  const audit = <>
    {pending && !account?.history.length && revised && <Option title="Adjust VAT Pricing Method">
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
    {!pending && account?.totalPaidCents > 0 &&
      <RefundControl key={account.revision} account={account} submit={submit} busy={busy} error={error} dirty={dirty} />}
    <Option title="Detailed Payment Records">
      {account?.reconciliation && <p>Reconciled by {account.reconciliation.actorUid}
        {' · '}{new Date(account.reconciliation.recordedAt).toLocaleString('en-ZA',{timeZone:'Africa/Johannesburg'})}
        <br />{account.reconciliation.notes}</p>}
      {agreement?.enabled && <p>Base price {money(agreement.baseCents)} · VAT {agreement.method}</p>}
      <button type="button" className="secondary" onClick={reload}>Refresh History</button>
      {!account?.history.length && <p>No recorded transactions.</p>}
      {account && paymentHistory(account).map(entry => <p key={entry.id}>
        <strong>{entry.label}{entry.reversed && ' (reversed)'}</strong> · {entry.day || 'Date unknown'} · {entry.method || (entry.reverses ? 'Correction' : 'Method unknown')}
        <br />Recorded{' '}
        {new Date(entry.date).toLocaleString('en-ZA', {timeZone: 'Africa/Johannesburg'})}
        {' · '}{entry.reference || 'No reference'} · {money(entry.amountCents)}
        {entry.reason && <><br />{entry.reason}</>}
        {entry.type === 'refund' && <><br />Recorded by {entry.actorUid}</>}
      </p>)}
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
    {!pending && !archived && (editing ?
      <fieldset disabled={busy}>
        <EditBooking {...editing} submit={submit} close={()=>setEditing(null)}
          stale={!account || account.revision !== editing.account.revision ||
            booking.editRevision !== editing.booking.editRevision || booking.financeRevision !== editing.booking.financeRevision}/>
      </fieldset> :
      <button type="button" disabled={busy || dirty || !account}
        onClick={()=>{setMessage(''); setError(''); setEditing({booking,account})}}>Edit Booking</button>)}
    <h3>Payments</h3>
    {error && <p role="alert">{error}</p>}
    {message && <p role="status">{message}</p>}
    {(busy || (!account && !error)) && <p role="status">{busy ? 'Saving…' : 'Loading payments…'}</p>}
    <fieldset disabled={busy}>
      {error && !account && <button type="button" onClick={reload}>Retry loading payments</button>}
      {account && <>
        {!pending && !opened && <>
          <p>Payment status unknown. Historical VAT treatment unknown.</p>
          {(booking.currency == null || booking.currency === 'ZAR') && !booking.financeRevision &&
            <ReconcilePayments booking={booking} submit={submit} />}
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
        {opened && <>
          <Bill snapshot={agreement} account={account} archived={archived} depositMet={due === 0}
            history={pending ? null : paymentHistory(account)} />
          {!archived && account.deadline && <>
            {account.outstandingCents>0 && <p className={account.overdue?'overdue':''}>Balance due {account.deadline}{account.overdue && ' · Overdue'}</p>}
            <BillingDetails key={account.revision} account={account} submit={submit}/>
          </>}
          {!archived && !free ? <DepositControls key={account.revision} account={account}
            pending={pending} priceVerified={priceVerified}
            setDirty={setDirty} submit={submit} busy={busy} error={error}>{audit}</DepositControls>
            : <PaymentOptions>{audit}</PaymentOptions>}
          {pending && (free || !account.outstandingCents || due === 0) &&
            <button type="button" disabled={dirty || !priceVerified}
            onClick={() => {
              if (window.confirm(free ? 'Explicitly approve complimentary accommodation and block these dates?'
                : 'Confirm this reservation and block the selected dates?')) {
                submit({type: 'confirm', complimentary: free}, 'Reservation confirmed.')
              }
            }}>{free ? 'Approve complimentary stay' : 'Confirm reservation'}</button>}
        </>}
        {!archived && <div className="cancel-area"><button type="button" className="danger" disabled={pending && account.totalPaidCents > 0}
          onClick={() => {
            if (window.confirm(pending ? 'Decline this request?' :
              'Cancel this stay and release its dates? Payments are preserved. No refund will be issued.')) {
              submit({type: pending ? 'decline' : 'cancel'}, pending ? 'Request declined.' : 'Reservation cancelled. Payments preserved.')
            }
          }}>{pending ? 'Decline request' : 'Cancel reservation'}</button></div>}
      </>}
    </fieldset>
  </section>
}
