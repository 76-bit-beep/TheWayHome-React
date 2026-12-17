import {useState} from 'react'
import {revisedTerms} from '../../functions/bookingEdit.js'
import {decimal, hundredths} from '../utils/depositInput.js'
import {zar} from '../utils/zar.js'
import Bill from './Bill.jsx'

export default function EditBooking({booking,account,submit,close,stale}) {
  const base = account.agreement?.baseCents ?? account.agreedTotalCents
  const initialUnit = account.depositUnit ?? 'amount'
  const initialDeposit = initialUnit === 'percentage' ? account.depositBps : account.requiredDepositCents
  const [price,setPrice] = useState(decimal(base))
  const [unit,setUnit] = useState(initialUnit)
  const [deposit,setDeposit] = useState(decimal(initialDeposit))
  const baseCents = hundredths(price)
  const value = deposit === '' && initialDeposit == null ? null : hundredths(deposit)
  const changed = base > 0 && (baseCents !== base || unit !== initialUnit ||
    value !== (initialDeposit ?? null) || (deposit !== '' && value == null))
  let preview = account
  let error = ''
  if (changed) {
    try {
      preview = {...account,...revisedTerms(account,baseCents,
        deposit === '' && initialDeposit == null ? null : unit,value)}
    } catch (err) { error = err.message }
  }

  async function save(event) {
    event.preventDefault()
    if (error || stale) return
    const fields = new FormData(event.currentTarget)
    const details = Object.fromEntries(['guestName','email','phone','notes','checkIn','checkOut']
      .map(key=>[key,fields.get(key)]))
    const summary = base == null ? 'Payment history is unknown.' :
      'Total ' + zar(preview.agreedTotalCents) + ', retained ' + zar(preview.totalPaidCents) +
      ', outstanding ' + zar(preview.outstandingCents) + '.'
    if (!window.confirm('Save changes to this confirmed booking? ' + summary +
      ' No email will be sent. Existing invoices will remain unchanged.')) return
    const adjustment = changed ? {baseCents,unit:preview.depositUnit,value,
      zeroApproved:fields.has('waiver'),reason:fields.get('reason')} : undefined
    if (await submit({type:'editBooking',revision:account.revision ?? null,
      editRevision:booking.editRevision ?? null,...details,guests:Number(fields.get('guests')),
      ...(changed ? {adjustment} : {})},'Booking changes saved.')) close()
  }

  return <form className="booking-edit" aria-label="Edit Booking" onSubmit={save}>
    <h3>Edit Booking</h3>
    <label>Guest name<input name="guestName" defaultValue={booking.guestName} required maxLength={120}/></label>
    <label>Email address<input name="email" type="email" defaultValue={booking.email} maxLength={254}/></label>
    <label>Telephone number<input name="phone" type="tel" defaultValue={booking.phone} maxLength={40}/></label>
    <label>Number of guests<input name="guests" type="number" min="1" max="5" required defaultValue={booking.guests}/></label>
    <label>Check-in date<input name="checkIn" type="date" required defaultValue={booking.checkIn}/></label>
    <label>Check-out date<input name="checkOut" type="date" required defaultValue={booking.checkOut}/></label>
    <label className="wide">Booking notes<textarea name="notes" rows="3" maxLength={2000} defaultValue={booking.notes}/></label>
    <small>Changing dates or guests keeps the agreed price and payment deadline. Review billing details below.</small>
    {base > 0 && <>
      <label>Agreed accommodation {account.agreement?.enabled ? 'base ' : ''}price (ZAR)
        <input required inputMode="decimal" value={price} onChange={e=>setPrice(e.target.value)}/>
      </label>
      <label>Deposit type<select value={unit} onChange={e=>{
        setUnit(e.target.value)
        setDeposit(decimal(e.target.value === 'percentage' ? preview.depositBps : preview.requiredDepositCents))
      }}>
        <option value="percentage">Percentage</option><option value="amount">Amount (ZAR)</option>
      </select></label>
      <label>Deposit requirement {unit === 'percentage' ? '(%)' : '(ZAR)'}
        <input inputMode="decimal" value={deposit} onChange={e=>setDeposit(e.target.value)}/>
      </label>
      {account.agreement?.enabled && <small>Original VAT {account.agreement.bps/100}% {account.agreement.method} applies.</small>}
      {changed && <label className="wide">Reason for financial change<input name="reason" required maxLength={250}/></label>}
      {changed && !error && preview.zeroApproved && <label><input name="waiver" type="checkbox" required/> Approve zero deposit</label>}
    </>}
    <div className="wide">
      {stale ? <p role="alert">Booking or payments changed. Cancel and reopen to review the latest figures.</p>
        : error ? <p role="alert">{error}</p>
        : base == null ? <p>Payment history unknown. Reconcile below before adjusting price or deposit.</p>
        : <><h4>Revised booking</h4><Bill account={preview} snapshot={preview.agreement}/></>}
      <button disabled={stale || !!error}>Save Changes</button>
      <button type="button" className="secondary" onClick={close}>Cancel</button>
      <small>Payments, corrections and refunds below are saved separately. Save or cancel this edit first to keep your changes.</small>
    </div>
  </form>
}
