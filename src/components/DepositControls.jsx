import {conflictReason} from '../../functions/ledger.js'
import {productionFinance} from '../firebase.js'
import {zar} from '../utils/zar.js'
import {Option, PaymentOptions} from './AdminAccordion.jsx'
import {useEffect, useRef, useState} from 'react'
import {remainingDeposit, requirement} from '../../functions/deposit.js'

import {decimal, hundredths} from '../utils/depositInput.js'

export function PaymentReference({value, onChange}) {
  return <details className="receipt-reference">
    <summary>Payment reference (optional){value.trim() && ' · added'}</summary>
    <label>Payment reference<input maxLength={250} value={value} onChange={event=>onChange(event.target.value)} /></label>
  </details>
}

function usePaymentDialog() {
  const dialog = useRef(null)
  useEffect(() => {
    const node = dialog.current
    node.showModal()
    return () => node.close()
  }, [])
  const [today] = useState(() => new Intl.DateTimeFormat('sv-SE', {timeZone:'Africa/Johannesburg'}).format(new Date()))
  return {dialog,today}
}

export function ArchiveDialog({booking,account,submit,busy,error,close}) {
  const {dialog}=usePaymentDialog()
  const restore=booking.archived
  const title=restore?'Restore Booking':'Archive Booking'
  return <dialog ref={dialog} aria-label={title} onCancel={event=>{
    event.preventDefault()
    if(!busy)close()
  }}>
    <h3>{title}</h3>
    <p>{booking.guestName} · {booking.checkIn} – {booking.checkOut}</p>
    <p>{restore?'Return this completed stay to Confirmed Reservations?':'Move this completed stay to the archive?'}
      {' '}Availability and financial history will stay unchanged.</p>
    {error && <span role="alert">{error}</span>}
    <div className="confirmation-actions">
      <button type="button" className="secondary" disabled={busy} onClick={close}>Back</button>
      <button type="button" disabled={busy} onClick={()=>submit({type:restore?'restore':'archive',
        revision:account.revision,archiveRevision:booking.archiveRevision??null},
      restore?'Booking restored.':'Booking archived.')}>{title}</button>
    </div>
  </dialog>
}

export function CancellationDialog({account,submit,busy,error,close}) {
  const {dialog,today}=usePaymentDialog()
  const [operationId]=useState(()=>crypto.randomUUID())
  const [choice,setChoice]=useState('full')
  const [partial,setPartial]=useState('')
  const [ack,setAck]=useState(false)
  const available=account.totalPaidCents ?? 0
  const refund=available>0 && choice!=='retain'
  const amount=choice==='full'?available:hundredths(partial)
  const valid=amount>0 && (choice==='full' || amount<available)
  return <dialog ref={dialog} aria-label="Cancel Reservation" className="refund-decline cancellation"
    onCancel={event=>{event.preventDefault();if(!busy)close()}}>
    <h3>Cancel Reservation</h3>
    <p>Cancellation releases the reserved dates. The website records refunds only and cannot transfer money.</p>
    <form onSubmit={async event=>{
      event.preventDefault()
      if(busy || (refund && (!valid || !ack)))return
      const {method,refundedOn}=Object.fromEntries(new FormData(event.currentTarget))
      const common={operationId,revision:account.revision ?? null}
      const command=refund ? {...common,type:'refund',cancel:choice,acknowledged:ack,
        amount:decimal(amount),method,refundedOn,reason:'Reservation cancelled',reference:'Refund '+operationId}
        : {...common,type:'cancel'}
      if(await submit(command,refund?'Refund recorded. Reservation cancelled.':'Reservation cancelled. Payments preserved.'))close()
    }}>
      {account.totalReceivedCents>0 && <>
        <div>Original booking value · {zar(account.agreedTotalCents)}</div>
        <div>Total payments received · {zar(account.totalReceivedCents)}</div>
        {account.totalRefundedCents>0 && <div>Previous refunds · {zar(account.totalRefundedCents)}</div>}
        <b>Remaining refundable amount · {zar(available)}</b>
      </>}
      {available>0 && <label>Refund option<select value={choice} onChange={event=>{
        setChoice(event.target.value);setAck(false)
      }}>
        <option value="full">Full refund</option>
        <option value="partial" disabled={available<2}>Partial refund</option>
        <option value="retain">Cancel without refund</option>
      </select></label>}
      {refund && <>
        <label>Refund amount (ZAR)<input required inputMode="decimal" readOnly={choice==='full'}
          value={choice==='full'?decimal(available):partial}
          onChange={event=>{setPartial(event.target.value);setAck(false)}}/></label>
        {!valid && <small>Enter a positive amount below {zar(available)} or choose Full refund.</small>}
        <div className="refund-fields">
          <label>Refund method<select name="method"><option>EFT</option><option>Cash</option><option>Card</option><option>Other</option></select></label>
          <label>Refund date<input type="date" name="refundedOn" defaultValue={today} max={today} required/></label>
        </div>
      </>}
      {available>0 && <b aria-live="polite">Net amount retained · {refund && !valid?'—':zar(available-(refund?amount:0))}</b>}
      {refund && <label className="refund-ack"><input type="checkbox" required checked={ack}
        onChange={event=>setAck(event.target.checked)}/>I confirm that the customer has been refunded.</label>}
      {error && <span role="alert">{error}</span>}
      <button type="button" className="secondary" disabled={busy} onClick={close}>Back</button>
      <button className="danger" disabled={busy || (refund && (!ack || !valid))}>
        {refund?'Refund & Cancel':'Cancel Reservation'}</button>
    </form>
  </dialog>
}

function RefundDeclineDialog({account,submit,busy,error,close}) {
  const {dialog,today}=usePaymentDialog()
  const [acknowledged,setAcknowledged]=useState(false)
  const [operationId]=useState(()=>crypto.randomUUID())
  const title='Confirm Refund & Decline'
  return <dialog ref={dialog} aria-label={title} className="refund-decline" onCancel={event=>{
    event.preventDefault()
    if (!busy) close()
  }}>
    <h3>{title}</h3>
    <p>Only record a refund you have already made outside this website. The website does not transfer money.</p>
    <form onSubmit={async event=>{
      event.preventDefault()
      if (!acknowledged || busy) return
      const {method,refundedOn}=Object.fromEntries(new FormData(event.currentTarget))
      await submit({type:'refund',decline:true,acknowledged,operationId,reference:'Refund '+operationId,
        revision:account.revision,amount:decimal(account.totalPaidCents),reason:conflictReason,method,refundedOn},
        'Refund recorded. Request declined and saved under Cancelled Reservations.')
    }}>
      <strong>Refund amount {zar(account.totalPaidCents)}</strong>
      <label>Refund date<input type="date" name="refundedOn" defaultValue={today} max={today} required/></label>
      <label>Refund method<select name="method"><option>EFT</option><option>Cash</option><option>Card</option><option>Other</option></select></label>
      <div><b>Reason</b> · {conflictReason}.</div>
      <label className="refund-ack"><input type="checkbox" required checked={acknowledged}
        onChange={event=>setAcknowledged(event.target.checked)}/>I confirm that the customer has been refunded.</label>
      {error && <span role="alert">{error}</span>}
      <button className="danger" disabled={busy || !acknowledged}>{busy ? 'Recording…' : title}</button>
      <button type="button" className="secondary" disabled={busy} onClick={close}>Back</button>
    </form>
  </dialog>
}

export function ConflictAction({account,submit,busy,error}) {
  const [open,setOpen]=useState(false)
  if (!account.totalPaidCents) return <button type="button" className="danger conflict-action"
    onClick={()=>{
      if (window.confirm('Decline this request? No refund is due.')) {
        submit({type:'decline',conflict:true},'Request declined and saved under Cancelled Reservations.')
      }
    }}>Decline Booking</button>
  return <>
    <button type="button" className="danger conflict-action" onClick={()=>setOpen(true)}>Refund &amp; Decline Booking</button>
    {open && <RefundDeclineDialog account={account} submit={submit} busy={busy} error={error} close={()=>setOpen(false)}/>}
  </>
}

export function PaymentDialog({refund, manualStatus, confirmationBlock, total, amount, remaining, shortcut, combine, reference, submit, close, busy, error}) {
  const {dialog,today}=usePaymentDialog()
  const unpaid = manualStatus && amount === 0
  const title = refund ? 'Record refund' : unpaid ? 'Confirm Booking Details' : 'Confirm Payment'
  return <dialog ref={dialog} aria-label={title} onCancel={event => {
    event.preventDefault()
    if (!busy) close()
  }}>
    <h3>{title}</h3>
    {refund && <p>Up to {zar(refund.totalPaidCents)}. Record money already returned. No bank transfer will be made.</p>}
    {manualStatus === 'pending' && <p>{unpaid ? 'This will save the booking as pending.' :
      'This will record the payment and save the booking as pending.'} The dates will remain available.</p>}
    {combine && <p>This will confirm the booking and reserve the selected dates.</p>}
    <form onSubmit={async event => {
      event.preventDefault()
      const fields = Object.fromEntries(new FormData(event.currentTarget))
      if (unpaid) {
        await submit(null)
        return
      }
      if (refund) {
        if (await submit({type:'refund', revision:refund.revision, ...fields}, 'Refund recorded.')) close()
        return
      }
      if (await submit({type: 'payment', ...fields, amount:decimal(amount), reference, ...(shortcut ? {shortcut} : {}),
        ...(combine ? {confirmBooking: true} : {})}, combine ? 'Payment recorded. Reservation confirmed.' : 'Payment recorded.')) close()
    }}>
      {unpaid ? <dl className="confirmation-amounts">
        <div><dt>Total booking price</dt><dd>{zar(total)}</dd></div>
        <div><dt>Payment received</dt><dd>{zar(0)}</dd></div>
        <div><dt>Outstanding balance</dt><dd>{zar(total)}</dd></div>
        <div><dt>Booking date</dt><dd>{today}</dd></div>
      </dl> : <>
        {refund ? <label>Refund amount (ZAR)<input name="amount" inputMode="decimal"
          pattern="[0-9]+([.][0-9]{1,2})?" required /></label> :
          <label>Payment amount (R)<input name="amount" readOnly value={decimal(amount)} /></label>}
        <label>{refund ? 'Refund date' : 'Date received'}<input name={refund ? 'refundedOn' : 'receivedOn'} type="date" defaultValue={today} max={today} required /></label>
        {remaining != null && <strong className="remaining">Remaining balance after payment {zar(remaining)}</strong>}
        <label>Payment method<select name="method"><option value="EFT">Bank transfer (EFT)</option><option>Cash</option><option>Card</option><option>Other</option></select></label>
        {refund && <>
          <label>Transaction reference<input name="reference" required maxLength={250} /></label>
          <label>Refund reason<input name="reason" required maxLength={250} /></label>
        </>}
      </>}
      {(confirmationBlock || error) && <span role="alert">{confirmationBlock || error}</span>}
      <div className="confirmation-actions"><button disabled={busy || !!confirmationBlock}>{busy ? 'Saving…' : 'Confirm'}</button>
        <button type="button" className="secondary" disabled={busy} onClick={close}>Back</button></div>
    </form>
  </dialog>
}

export function RefundControl({account, submit, busy, error, dirty}) {
  const [open, setOpen] = useState(false)
  return <Option title="Record Refund">
    {!account.totalPaidCents ? <p>No payments available to refund.</p> : <>
    <p>Available to refund · {zar(account.totalPaidCents)}</p>
    <button type="button" className="danger" disabled={dirty} onClick={() => setOpen(true)}>Enter refund details</button>
    {open && <PaymentDialog refund={account} submit={submit} busy={busy} error={error} close={() => setOpen(false)} />}
    </>}
  </Option>
}

export default function DepositControls({account, setDirty, submit, busy, error, pending, priceVerified, confirmationBlock, primary, children}) {
  const [draft, setDraft] = useState(null)
  const [popup, setPopup] = useState(null)
  const [part,setPart] = useState('')
  const [reference,setReference] = useState('')
  const balance = account.outstandingCents
  const cents = hundredths(part)
  const valid = cents > 0 && cents <= balance
  const due = remainingDeposit(account)
  const total = account.agreedTotalCents
  const input = draft ? requirement(total, draft.unit, hundredths(draft.text)) : account
  const zero = input?.requiredDepositCents === 0
  const edit = (unit, text) => {
    setDirty(true)
    setDraft({unit, text})
  }
  const blocked = !!draft || (pending && (!priceVerified || !!confirmationBlock))
  return <>
    {account.outstandingCents > 0 && <>
      {pending && <div className="quick-pay">
        {!!due && <button type="button" disabled={blocked}
          onClick={() => setPopup({amount:due, shortcut:'deposit', combine:true})}>Deposit Received – Confirm Booking</button>}
        <button type="button" disabled={blocked}
          onClick={() => setPopup({amount:balance, shortcut:'full', combine:true})}>Full Payment Received – Confirm Booking</button>
      </div>}
      <div className={pending ? 'pending-part' : 'collect-payment'}>
        {!pending && <label>Outstanding Payment (R)<input value={decimal(balance)} readOnly /></label>}
        <label>Part Payment (R)<input inputMode="decimal" value={part} aria-invalid={!!part && !valid}
          onChange={event=>setPart(event.target.value)} /></label>
        {!pending && <button type="button" disabled={blocked}
          onClick={()=>setPopup({amount:balance, shortcut:'full'})}>Full Payment Received</button>}
        <button type="button" className="part" disabled={!!draft || !valid}
          onClick={()=>setPopup({amount:cents})}>Part Payment Received</button>
      </div>
      {part && !valid && <small role="alert">Enter a positive amount up to {zar(balance)} with at most two decimal places.</small>}
      {pending && <small>Part Payment Received records money only. It does not reserve dates.</small>}
      <PaymentReference value={reference} onChange={setReference}/>
      {pending && <small>{productionFinance ? 'Check delivery status under Invoices.' : import.meta.env.MODE === 'owner-review' ? 'Test capture only. No emails sent.' : 'Emails are captured locally only.'}</small>}
    </>}
    {primary}
    <PaymentOptions>
      {pending && <Option title="Adjust Deposit" summary={draft ? 'Unsaved changes' : undefined}>
        <form onSubmit={event => {
          event.preventDefault()
          if (!draft || !input) return
          const reason = new FormData(event.currentTarget).get('reason')
          submit({type: 'configure', unit: draft.unit, value: hundredths(draft.text),
            zeroApproved: zero, reason, revision: account.revision}, 'Deposit requirement saved.')
        }}>
          <label>Deposit %<input inputMode="decimal" value={draft?.unit === 'percentage' ? draft.text : decimal(input?.depositBps)}
            onChange={e => edit('percentage', e.target.value)} /></label>
          <label>Deposit amount (ZAR)<input inputMode="decimal" value={draft?.unit === 'amount' ? draft.text : decimal(input?.requiredDepositCents)}
            onChange={e => edit('amount', e.target.value)} /></label>
          {draft && <>
            {!input && <span role="alert">Use 0–100% or an amount within the price, up to two decimals.</span>}
            {zero && <label><input type="checkbox" required /> I approve a zero-deposit exception</label>}
            <label>Reason{zero || account.history.length ? ' (required)' : ''}
              <input name="reason" maxLength="250" required={zero || !!account.history.length} /></label>
            <button disabled={!input}>Save requirement</button>
            <button type="button" className="secondary" onClick={() => {setDirty(false); setDraft(null)}}>Discard</button>
          </>}
        </form>
      </Option>}
      {children}
    </PaymentOptions>
    {/* One fallback per account revision also protects retries before the refreshed balance arrives. */}
    {popup && <PaymentDialog {...popup} confirmationBlock={popup.combine ? confirmationBlock : undefined} remaining={balance-popup.amount}
      reference={reference.trim() || 'Receipt '+account.revision} busy={busy} error={error} submit={submit} close={() => setPopup(null)} />}
  </>
}
