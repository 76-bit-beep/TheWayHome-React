import {useState} from 'react'
import {hundredths} from '../utils/depositInput.js'
import {zar} from '../utils/zar.js'

const empty = {amount:'', receivedOn:'', method:'', reference:''}

export default function ReconcilePayments({booking, submit}) {
  const known = Number.isFinite(booking.agreedTotal)
  const [price,setPrice] = useState(known ? String(booking.agreedTotal) : '')
  const [deposit,setDeposit] = useState('')
  const [mode,setMode] = useState('')
  const [items,setItems] = useState([empty])
  const [opening,setOpening] = useState(empty)
  const [today] = useState(() => new Date(Date.now()+7200000).toISOString().slice(0,10))
  const entries = mode === 'payments' ? items : mode === 'opening' ? [opening] : []
  const total = hundredths(price)
  const due = hundredths(deposit)
  const paid = entries.reduce((sum,item) => sum + (hundredths(item.amount) ?? 0),0)
  const invalid = total == null || paid > total || (deposit !== '' && (due == null || due > total))
    || entries.some(entry => !hundredths(entry.amount))
  function update(index,field,value) {
    if (mode === 'opening') setOpening({...opening,[field]:value})
    else setItems(items.map((entry,i) => i === index ? {...entry,[field]:value} : entry))
  }

  return <details>
    <summary>Reconcile Payment Records</summary>
    <p>Use the original ZAR agreement. Leave unknown deposit and payment details blank. No current rates or VAT will be applied.</p>
    <form className="reconciliation" onSubmit={event => {
      event.preventDefault()
      const fields = new FormData(event.currentTarget)
      if (invalid || !mode || !window.confirm('Create the historical account for ' + zar(total) +
        ' with ' + zar(paid) + ' received? This can only be done once.')) return
      submit({type:'reconcile',price,deposit,mode,entries,notes:fields.get('notes'),
        complimentary:fields.has('complimentary'),zeroApproved:fields.has('zeroApproved')},
      'Historical payments reconciled.')
    }}>
      <label>Original agreed price (ZAR)<input required inputMode="decimal" readOnly={known}
        value={price} onChange={event=>setPrice(event.target.value)} /></label>
      <label>Required deposit if known (ZAR)<input inputMode="decimal"
        value={deposit} onChange={event=>setDeposit(event.target.value)} /></label>
      {total === 0 && <label><input required name="complimentary" type="checkbox" /> Confirm complimentary stay</label>}
      {total > 0 && due === 0 && <label><input required name="zeroApproved" type="checkbox" /> Confirm zero-deposit exception</label>}
      <label>Historical receipts<select required value={mode} onChange={event=>setMode(event.target.value)}>
        <option value="">Select verified history</option>
        <option value="unpaid">No payments received</option>
        <option value="payments">Individual payments</option>
        <option value="opening">Historical opening balance</option>
      </select></label>
      {entries.map((item,index)=><fieldset key={index}>
        <legend>{mode === 'opening' ? 'Opening balance of money received' : 'Historical payment ' + (index+1)}</legend>
        <label>Amount received (ZAR)<input inputMode="decimal" required value={item.amount}
          onChange={event=>update(index,'amount',event.target.value)} /></label>
        <label>Payment date if known<input type="date" max={today} value={item.receivedOn}
          onChange={event=>update(index,'receivedOn',event.target.value)} /></label>
        <label>Method if known<input maxLength={250} value={item.method}
          onChange={event=>update(index,'method',event.target.value)} /></label>
        <label>Reference if known<input maxLength={250} value={item.reference}
          onChange={event=>update(index,'reference',event.target.value)} /></label>
        {entries.length > 1 && <button className="secondary" type="button"
          onClick={()=>setItems(items.filter((_,i)=>i!==index))}>Remove payment</button>}
      </fieldset>)}
      {mode === 'payments' && items.length < 200 && <button type="button" className="secondary"
        onClick={()=>setItems([...items,empty])}>Add historical payment</button>}
      <label>Reconciliation notes<input name="notes" maxLength={250} required /></label>
      {mode && total != null && <strong>Received {zar(paid)}
        {booking.status !== 'cancelled' && paid <= total && ' · Outstanding ' + zar(total-paid)}</strong>}
      {invalid && price && <span role="alert">Check amounts and the agreed price. Use up to two decimals.</span>}
      <button disabled={invalid || !mode}>Confirm reconciliation</button>
    </form>
  </details>
}
