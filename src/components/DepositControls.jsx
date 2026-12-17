import {productionFinance} from '../firebase.js'
import {zar} from '../utils/zar.js'
import {Option, PaymentOptions} from './AdminAccordion.jsx'
import {useEffect, useRef, useState} from 'react'
import {remainingDeposit, requirement} from '../../functions/deposit.js'

import {decimal, hundredths} from '../utils/depositInput.js'

function PaymentDialog({refund, amount, shortcut, combine, submit, close, busy, error}) {
  const dialog = useRef(null)
  useEffect(() => {
    const node = dialog.current
    node.showModal()
    return () => node.close()
  }, [])
  const [today] = useState(() => new Date(Date.now() + 7200000).toISOString().slice(0, 10))
  const title = refund ? 'Record refund' : 'Confirm payment'
  return <dialog ref={dialog} aria-label={title} onCancel={event => {
    event.preventDefault()
    if (!busy) close()
  }}>
    <h3>{title}</h3>
    {refund && <p>Up to {zar(refund.totalPaidCents)}. Record money already returned. No bank transfer will be made.</p>}
    {combine && <p>This will also confirm the booking and block the dates.</p>}
    <form onSubmit={async event => {
      event.preventDefault()
      const fields = Object.fromEntries(new FormData(event.currentTarget))
      if (refund) {
        if (await submit({type:'refund', revision:refund.revision, ...fields}, 'Refund recorded.')) close()
        return
      }
      if (await submit({type: 'payment', ...fields, ...(shortcut ? {shortcut} : {}),
        ...(combine ? {confirmBooking: true} : {})}, combine ? 'Payment recorded. Reservation confirmed.' : 'Payment recorded.')) close()
    }}>
      <label>{refund ? 'Refund' : 'Payment'} amount (ZAR)<input name="amount" inputMode="decimal" readOnly={!!shortcut}
        defaultValue={decimal(amount)} pattern="[0-9]+([.][0-9]{1,2})?" required /></label>
      <label>Payment method<select name="method"><option>EFT</option><option>Cash</option><option>Card</option><option>Other</option></select></label>
      <label>{refund ? 'Transaction reference' : 'Payment reference'}<input name="reference" required maxLength="250" /></label>
      <label>{refund ? 'Refund date' : 'Date received'}<input name={refund ? 'refundedOn' : 'receivedOn'} type="date" defaultValue={today} max={today} required /></label>
      {refund && <label>Refund reason<input name="reason" required maxLength={250} /></label>}
      {error && <span role="alert">{error}</span>}
      <div><button disabled={busy}>{busy ? 'Saving…' : 'Confirm'}</button>
        <button type="button" className="secondary" disabled={busy} onClick={close}>Back</button></div>
    </form>
  </dialog>
}

export function RefundControl({account, submit, busy, error, dirty}) {
  const [open, setOpen] = useState(false)
  return <Option title="Record Refund">
    <p>Available to refund · {zar(account.totalPaidCents)}</p>
    <button type="button" className="secondary" disabled={dirty} onClick={() => setOpen(true)}>Enter refund details</button>
    {open && <PaymentDialog refund={account} submit={submit} busy={busy} error={error} close={() => setOpen(false)} />}
  </Option>
}

export default function DepositControls({account, setDirty, submit, busy, error, pending, priceVerified, children}) {
  const [draft, setDraft] = useState(null)
  const [popup, setPopup] = useState(null)
  const due = remainingDeposit(account)
  const total = account.agreedTotalCents
  const input = draft ? requirement(total, draft.unit, hundredths(draft.text)) : account
  const zero = input?.requiredDepositCents === 0
  const edit = (unit, text) => {
    setDirty(true)
    setDraft({unit, text})
  }
  const blocked = !!draft || (pending && !priceVerified)
  return <>
    {account.outstandingCents > 0 && <>
      <div className="quick-pay">
        {!!due && <button type="button" disabled={blocked}
          onClick={() => setPopup({amount: due, shortcut: 'deposit', combine: pending})}>
          {pending ? 'Deposit Received – Confirm Booking' : 'Deposit Received'}
        </button>}
        <button type="button" disabled={blocked}
          onClick={() => setPopup({amount: account.outstandingCents, shortcut: 'full', combine: pending})}>
          {pending ? 'Full Payment Received – Confirm Booking' : 'Full Payment Received'}
        </button>
      </div>
      <small>{productionFinance ? 'Check delivery status under Invoices.' : import.meta.env.MODE === 'owner-review' ? 'Test capture only. No emails sent.' : 'Emails are captured locally only.'}</small>
    </>}
    <PaymentOptions>
      {account.outstandingCents > 0 && <Option title="Record Custom Payment">
        <button type="button" disabled={!!draft} className="secondary"
          onClick={() => setPopup({amount: null})}>Custom payment</button>
        {pending && <small> Records money only. Dates remain available.</small>}
      </Option>}
      <Option title="Adjust Deposit" summary={draft ? 'Unsaved changes' : undefined}>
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
      </Option>
      {children}
    </PaymentOptions>
    {popup && <PaymentDialog {...popup} busy={busy} error={error} submit={submit} close={() => setPopup(null)} />}
  </>
}
