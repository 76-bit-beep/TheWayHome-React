import {zar} from '../utils/zar.js'
import {manualAmounts} from '../utils/manualBooking.js'
import {PaymentDialog, PaymentReference} from './DepositControls.jsx'
import {Line} from './Bill.jsx'
import './ManualReservation.css'
import ManualCalendar from './ManualCalendar.jsx'

import {financeEnabled, ownerReview} from '../firebase.js'
import {finance} from '../utils/adminFinance.js'
import {useState, useEffect, useRef} from 'react'
import {createConfirmedReservation} from '../utils/availabilityFirestore'
import {isStayBlocked} from '../utils/bookingAvailability'

import {loadPricing, quotation} from '../utils/pricing.js'

import {defaultDepositBps} from '../../functions/deposit.js'
import {decimal} from '../utils/depositInput.js'

const initialForm = {
  guestName: '',
  email: '',
  phone: '',
  checkIn: '',
  checkOut: '',
  guests: 2,
  notes: ''
}

function ManualReservation({defaultBps, vatDirty, pricingVersion, bookings, pending, today, availabilityError, onSaved, onCancel}) {
  const submission = useRef(null)
  const [form, setForm] = useState({...initialForm})
  const lock = useRef(false)
  const [reference,setReference] = useState('')
  const [dialog, setDialog] = useState(null)
  const [saving, setSaving] = useState(false)
  const [interrupted, setInterrupted] = useState(false)
  const [agreedPrice, setAgreedPrice] = useState(null)
  const [depositDraft, setDepositDraft] = useState(null)
  const [paymentChoice, setPaymentChoice] = useState(null)
  const [approved, setApproved] = useState(false)
  const [error, setError] = useState('')

  const updateField = (event) => {
    const {name, value} = event.target

    setForm((current) => ({
      ...current,
      [name]: value
    }))

    setError('')
  }

  const nights = form.checkIn && form.checkOut
    ? Math.max(
        0,
        Math.round(
          (Date.parse(`${form.checkOut}T12:00:00Z`) -
            Date.parse(`${form.checkIn}T12:00:00Z`)) /
            86400000
        )
      )
    : 0

  const [pricing, setPricing] = useState(null)
  const [pricingError, setPricingError] = useState('')
  const [pricingAttempt, retryPricing] = useState(0)

  useEffect(() => {
    let active = true

    loadPricing()
      .then(result => {
        if (active) {setPricing(result); setPricingError('')}
      })
      .catch(err => {
        if (!active) return
        setPricing(null)
        if (err.code === 'pricing/missing') {
          setPricingError('No standard rate saved. Open Advanced Options → Price Management → Standard Pricing and save the nightly rate.')
        } else if (err.code === 'permission-denied') {
          setPricingError('Pricing access was denied. Sign in again or check the database permissions.')
        } else if (err.message === 'Invalid pricing configuration') {
          setPricingError('Check the saved standard and seasonal rates under Advanced Options → Price Management.')
        } else {
          setPricingError('Pricing could not be retrieved. Check your connection and retry.')
        }
      })

    return () => {
      active = false
    }
  }, [pricingVersion, pricingAttempt])

  let quote = null
  let quoteError = ''

  if (pricing && nights > 0) {
    try {
      quote = quotation(
        form.checkIn,
        form.checkOut,
        Number(form.guests),
        pricing.settings,
        pricing.seasons
      )

    } catch (err) {
      quoteError = err.message
    }
  }

  const standard = quote?.snapshot.grossCents
  const price = agreedPrice ?? decimal(standard)
  const bps = defaultBps ?? defaultDepositBps
  const unpaid = quote && manualAmounts(quote.snapshot, price, '0', bps)
  const paid = depositDraft ?? decimal(unpaid?.required)
  const candidate = quote && manualAmounts(quote.snapshot, price, paid, bps)
  const paymentKey = JSON.stringify([price, paid, bps, form.checkIn, form.checkOut, form.guests, quote?.snapshot.version])
  // A new quote must never revive an earlier acknowledgement.
  if (paymentChoice && paymentChoice.key !== paymentKey) setPaymentChoice(null)
  const selected = paymentChoice?.key === paymentKey ? paymentChoice.kind : null
  const amounts = candidate?.error || selected === 'deposit' ? candidate :
    selected === 'full' ? manualAmounts(quote.snapshot, price, decimal(unpaid.total), bps) : unpaid

  function acknowledge(kind) {
    setPaymentChoice(kind ? {kind, key:paymentKey} : null)
    setApproved(false)
    setError('')
  }
  const {total, received, required, outstanding, percent} = amounts ?? {}
  const complimentary = total === 0
  const conflict = nights > 0 && isStayBlocked(bookings, form.checkIn, form.checkOut)
  const invalid = !!(saving || vatDirty || availabilityError || !quote || quoteError || pricingError ||
    amounts?.error || conflict || form.checkIn < today || interrupted)
  const below = financeEnabled && received < required
  const approvalKey = JSON.stringify([form.guestName, form.checkIn, form.checkOut, total, received, required])
  const authorised = below && approved === approvalKey

  async function save(confirm, payment) {
    if (invalid || lock.current || Boolean(payment) !== (received > 0) || (confirm && below && !authorised) ||
        (received > 0 && payment?.amount !== decimal(received))) {
      setDialog(null)
      setError('Review the dates, payment and authorisation before saving.')
      return
    }
    lock.current = true
    setSaving(true)
    setError('')
    try {
      const latestPricing = await loadPricing()
      const latestQuote = quotation(form.checkIn, form.checkOut, form.guests,
        latestPricing.settings, latestPricing.seasons)
      setPricing(latestPricing)
      if (JSON.stringify(latestQuote) !== JSON.stringify(quote)) {
        setDialog(false)
        setError('Pricing has changed. Review the updated price before saving.')
        return
      }
      const details = {...form, originalQuotedTotal: quote.total, agreedTotal: amounts.base}
      if (!financeEnabled) {
        if (confirm && received === 0) {
          await createConfirmedReservation(details)
          onSaved({message:'Reservation confirmed.'})
        }
        return
      }

      const request = {...details, type:'manual', source:'bookingRequests',
        version:quote.snapshot.version, method:amounts.agreement.method,
        unit:'percentage', value:amounts.value, complimentary, zeroApproved:false, reason:'',
        manualStatus:confirm ? 'confirmed' : 'pending', belowApproved:confirm && authorised,
        receipt:payment ? {amount:payment.amount, reference:payment.reference.trim(),
          method:payment.method, receivedOn:payment.receivedOn} : null}
      const key = JSON.stringify(request)
      if (submission.current?.key !== key) submission.current = {key, id:crypto.randomUUID()}
      const sourceId = submission.current.id
      const result = await finance({...request, sourceId, operationId:sourceId})
      const status = confirm ? 'Reservation confirmed.' : 'Saved as pending. Dates remain available.'
      onSaved({bookingId:result.bookingId, message:(payment ? 'Payment recorded. ' : '') + status})
      return true
    } catch (err) {
      setDialog(false)
      const uncertain = financeEnabled && !['functions/failed-precondition','functions/invalid-argument',
        'functions/permission-denied','functions/unauthenticated'].includes(err.code)
      if (uncertain) setInterrupted(true)
      setError(uncertain ? 'Save could not be verified. Check bookings and payment history before trying again.' :
        financeEnabled ? err.message : 'Could not save. Check availability and permissions.')
    } finally {
      lock.current = false
      setSaving(false)
    }
  }

  function handleSubmit(event) {
    event.preventDefault()
    if (invalid) return
    setError('')
    const confirm = event.nativeEvent.submitter?.value === 'confirm'
    if (!form.guestName.trim()) return setError('Please enter a guest name.')
    if ((!confirm && !financeEnabled) || (confirm && below && !authorised)) return
    setDialog({status:confirm ? 'confirmed' : 'pending', key:paymentKey})
  }

  function selectDates(checkIn, checkOut) {
    setForm(current => ({...current, checkIn, checkOut}))
    setError('')
  }

  return <section className="manual-page">
    <div className="manual-header">
      <button type="button" onClick={onCancel} disabled={saving} autoFocus>← Back to Dashboard</button>
      <h1>Add Manual Reservation</h1>
    </div>
    {ownerReview && <p className="admin-notice">Owner review · TEST bookings only · No emails sent</p>}
    <form onSubmit={handleSubmit}>
      <fieldset disabled={saving || interrupted}>
        <section className="manual-guest">
          <h2>Guest Details</h2>
          <label>Guest Name *
            <input name="guestName" value={form.guestName} onChange={updateField} maxLength={120} required />
          </label>
          <div className="manual-pair">
            <label>Email Address
              <input type="email" name="email" value={form.email} onChange={updateField} maxLength={254}/>
            </label>
            <label>Telephone Number
              <input type="tel" name="phone" value={form.phone} onChange={updateField} maxLength={40}/>
            </label>
          </div>
        </section>
        <section className="manual-stay">
          <h2>Reservation Details</h2>
          <ManualCalendar bookings={bookings} pending={pending} today={today} unavailable={!!availabilityError}
            checkIn={form.checkIn} checkOut={form.checkOut} select={selectDates} />
          <div className="manual-pair manual-dates">
            <label>Check-in *
              <input type="date" name="checkIn" min={today} required value={form.checkIn}
                onChange={e=>selectDates(e.target.value, e.target.value < form.checkOut ? form.checkOut : '')}/>
            </label>
            <label>Check-out *
              <input type="date" name="checkOut" min={form.checkIn || today} required value={form.checkOut}
                onChange={e=>selectDates(form.checkIn,e.target.value)}/>
            </label>
          </div>
          {availabilityError && <p role="alert">Waiting for availability. Check your connection before booking.</p>}
          {conflict && <p role="alert">These dates overlap a confirmed stay or blocked dates. Choose different dates.</p>}
          {form.checkIn && form.checkIn < today && <p role="alert">Choose today or a later arrival.</p>}
          {form.checkOut && form.checkOut <= form.checkIn && <p role="alert">Check-out must be after check-in.</p>}
          <div className="guest-stepper" role="group" aria-label="Guests">
            <strong>Guests</strong>
            <button type="button" aria-label="Remove guest" disabled={form.guests<=1}
              onClick={()=>setForm({...form,guests:form.guests-1})}>−</button>
            <output>{form.guests}</output>
            <button type="button" aria-label="Add guest" disabled={form.guests>=5}
              onClick={()=>setForm({...form,guests:form.guests+1})}>+</button>
          </div>
          <details>
            <summary>Reservation Notes <small>(optional)</small></summary>
            <textarea name="notes" aria-label="Reservation Notes" value={form.notes}
              onChange={updateField} maxLength={2000} rows={3}/>
          </details>
        </section>
        <section className="manual-summary billing-section">
          <h2>Booking Summary</h2>
          {!pricing && !pricingError && <p>Loading pricing…</p>}
          {(pricingError || quoteError) && <p role="alert">{pricingError || quoteError}</p>}
          {pricingError && <button type="button" onClick={()=>{setPricingError(''); retryPricing(n=>n+1)}}>Retry pricing</button>}
          {!quote && !quoteError && !pricingError && <p>Select your dates to see the standard price.</p>}
          <div className="manual-pair">
            <label>Agreed Price (R)
              <input name="price" inputMode="decimal" required disabled={!quote}
                value={price} onFocus={e=>e.target.select()} onChange={event=>{setAgreedPrice(event.target.value); setApproved(false); setError('')}}/>
            </label>
            <label>Deposit Paid (R)
              <input name="paid" inputMode="decimal" required disabled={!financeEnabled || !quote}
                value={paid} onFocus={e=>e.target.select()} onChange={event=>{setDepositDraft(event.target.value); setApproved(false); setError('')}}/>
            </label>
            {financeEnabled && <>
              <button type="button" className="acknowledge full" aria-pressed={selected==='full'}
                disabled={!amounts?.total} onClick={()=>acknowledge('full')}>Full Payment Received</button>
              <button type="button" className="acknowledge deposit" aria-pressed={selected==='deposit'}
                disabled={!candidate?.received} onClick={()=>acknowledge('deposit')}>Deposit Paid</button>
            </>}
          </div>
          {financeEnabled && quote && !amounts?.error && !complimentary &&
            <div className="payment-choice" role="status">
              {selected ? <>
                <strong>✓ {selected==='full' ? 'Full payment' : 'Deposit'} acknowledged</strong>
                <button type="button" onClick={()=>acknowledge(null)}>Clear payment</button>
              </> : <small>No payment selected. Choose a button above to record money received when saving.</small>}
            </div>}
          {received > 0 && <PaymentReference value={reference} onChange={setReference}/>}
          {agreedPrice!==null && <button type="button" className="restore" onClick={()=>{setAgreedPrice(null); acknowledge(null)}}>Restore standard price</button>}
          {amounts?.error && <p role="alert">{amounts.error}</p>}
          <div className="bill" aria-live="polite">
            <dl>
              {amounts && !amounts.error && <>
                <Line label="Total booking price" cents={total} tone="bill-total"
                  note={amounts.agreement.enabled ? 'Includes VAT of '+zar(amounts.agreement.vatCents) : null} />
                <div className="bill-line bill-paid"><dt>Payment received</dt>
                  <dd>{zar(received)} <small>({percent}%)</small></dd>
                </div>
                <Line label="Outstanding balance" cents={outstanding} tone={'bill-total '+(outstanding?'bill-due':'bill-paid')} />
              </>}
            </dl>
          </div>
          {!financeEnabled && <p>Pending requests and payments require the finance environment.</p>}
          {financeEnabled && amounts && !amounts.error && <>
            {!complimentary && <small>Required deposit {zar(required)} ({amounts.value / 100}%)</small>}
            <p className="manual-hint">Pending bookings do not reserve dates, even when payment has been received.</p>
            {complimentary && <label className="approval"><input type="checkbox" required/> I approve complimentary accommodation</label>}
            {below && <label className="approval"><input type="checkbox" checked={authorised}
              onChange={event=>{setApproved(event.target.checked ? approvalKey : false);setError('')}}/>
              I authorise confirmation with a deposit below the required amount.</label>}
          </>}
          {quote && <details>
            <summary>Nightly price breakdown</summary>
            <p>{nights} {nights===1?'night':'nights'} × {form.guests} {form.guests===1?'guest':'guests'} · Standard price {zar(standard)}</p>
            {quote.breakdown.map(night=><p key={night.date}>{night.date} · {night.season} · {zar(night.grossCents)}</p>)}
          </details>}
        </section>
      </fieldset>
      {error && <p role="alert">{error}</p>}
      <div className="manual-actions">
        <button type="submit" value="pending" disabled={invalid || !financeEnabled}>Save as Pending</button>
        <button type="submit" value="confirm" disabled={invalid || (below && !authorised)}>Confirm Booking</button>
      </div>
    </form>
    {dialog && dialog.key === paymentKey && <div className="payments">
      <PaymentDialog amount={received} total={total} manualStatus={dialog.status} combine={dialog.status==='confirmed'}
        reference={reference.trim() || 'Manual reservation'}
        submit={payment=>save(dialog.status==='confirmed',payment)}
        busy={saving} error={error} close={()=>setDialog(false)}/>
    </div>}
  </section>
}

export default ManualReservation


