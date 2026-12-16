import {zar} from '../utils/zar.js'
import {terms as calculateTerms} from '../../functions/pricing.js'
import {Method} from './VatSettings.jsx'
import Bill from './Bill.jsx'
import ManualCalendar from './ManualCalendar.jsx'

import {financeEnabled} from '../firebase.js'
import {finance} from '../utils/adminFinance.js'
import {useState, useEffect, useRef} from 'react'
import {createConfirmedReservation} from '../utils/availabilityFirestore'
import {isStayBlocked} from '../utils/bookingAvailability'

import {loadPricing, quotation} from '../utils/pricing.js'

import {defaultDepositBps, requirement} from '../../functions/deposit.js'
import {decimal, hundredths} from '../utils/depositInput.js'

const initialForm = {
  guestName: '',
  email: '',
  phone: '',
  checkIn: '',
  checkOut: '',
  guests: 2,
  notes: ''
}

function ManualReservation({defaultBps, vatDirty, pricingVersion, bookings = [], onSaved, onCancel}) {
  const submission = useRef(null)
  const [form, setForm] = useState({...initialForm})
  const [override, setOverride] = useState(null)
  const method = override?.version === pricingVersion ? override?.method : undefined
  const standardDeposit = {unit:'percentage',text:decimal(defaultBps ?? defaultDepositBps)}
  const [overrideDeposit,setDraft] = useState(null)
  const draft = overrideDeposit ?? standardDeposit
  const [saving, setSaving] = useState(false)
  const [agreedPrice, setAgreedPrice] = useState('')
  const [error, setError] = useState('')

  const updateField = (event) => {
    const {name, value} = event.target

    if (['checkIn', 'checkOut', 'guests'].includes(name)) {
      setAgreedPrice('')
    }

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

  const total = quote?.total ?? 0

  const finalPrice = agreedPrice.trim() === ''
    ? total
    : Number(agreedPrice)

  const validFinalPrice =
    Number.isInteger(finalPrice) &&
    finalPrice >= 0 &&
    finalPrice <= 15000000

  const complimentary = finalPrice === 0
  const unit = complimentary ? 'percentage' : draft.unit
  const value = complimentary ? 0 : hundredths(draft.text)
  const vat = pricing?.settings.vat
  const agreement = calculateTerms(finalPrice, vat, pricing?.settings.version, vat?.enabled ? method : undefined)
  const deposit = requirement(agreement?.grossCents, unit, value)
  const waiver = !complimentary && deposit?.requiredDepositCents === 0

  const handleSubmit = async (event) => {
    event.preventDefault()
    if (saving || vatDirty) return
    setError('')

    if (!form.guestName.trim()) {
      setError('Please enter a guest name.')
      return
    }

    if (!form.checkIn || !form.checkOut || nights < 1) {
      setError('Please select valid arrival and departure dates.')
      return
    }

    const guests = Number(form.guests)

    if (!Number.isInteger(guests) || guests < 1 || guests > 5) {
      setError('Please select between 1 and 5 guests.')
      return
    }

    
            const conflict = isStayBlocked(
            bookings,
            form.checkIn,
            form.checkOut
            )

            if (conflict) {
            setError(
                'These dates overlap an existing confirmed reservation ' +
                'or an active pending booking.'
            )
            return
            }


    if (!quote || quoteError || pricingError) {
      setError(quoteError || pricingError || 'Pricing is not ready.')
      return
    }

    if (!validFinalPrice) {
      setError('Please enter a valid final reservation price.')
      return
    }

    const fields = new FormData(event.currentTarget)
    const terms = {
      unit, value, complimentary: fields.has('complimentary'),
      zeroApproved: fields.has('zeroApproved'), reason: fields.get('reason')?.trim() || ''
    }
    if (financeEnabled && (!deposit || (waiver && !terms.reason))) {
      setError('Review the required deposit and any exception reason.')
      return
    }

    setSaving(true)

    try {
                const latestPricing = await loadPricing()

      const latestQuote = quotation(
        form.checkIn,
        form.checkOut,
        guests,
        latestPricing.settings,
        latestPricing.seasons
      )

      setPricing(latestPricing)


      if (JSON.stringify(latestQuote) !== JSON.stringify(quote)) {
        setError('Pricing has changed. Review the updated price before saving.')
        return
      }

      if (!window.confirm(
        financeEnabled ? 'Save this pending request for ' + zar(agreement.grossCents) +
          (agreement.enabled ? ' including VAT of ' + zar(agreement.vatCents) : ' with VAT disabled') +
          '? Dates remain available until confirmation.' :
        `Confirm reservation for ${zar(finalPrice * 100)} and block the selected dates?`
      )) {
        return
      }

      const details = {
        originalQuotedTotal: latestQuote.total,
        agreedTotal: finalPrice,
            guestName: form.guestName,
            email: form.email,
            phone: form.phone,
            checkIn: form.checkIn,
            checkOut: form.checkOut,
            guests,
            notes: form.notes
      }
      if (financeEnabled) {
        Object.assign(details, terms, {version:quote.snapshot.version, method:agreement.method})
        const key = JSON.stringify(details)
        if (submission.current?.key !== key) submission.current = {key, id: crypto.randomUUID()}
        const {id} = submission.current
        await finance({...details, type: 'manual', source: 'bookingRequests', sourceId: id, operationId: id})
        submission.current = null
      } else {
        await createConfirmedReservation(details)
      }

      setForm({...initialForm})
      setAgreedPrice('')
      setOverride(null)
      setDraft(null)
      onSaved?.()
    } catch (err) {
      console.error('Manual reservation failed:', err)
      setError(financeEnabled ? err.message : 'Could not save the reservation. Check Firebase permissions.')
    } finally {
      setSaving(false)
    }
  }

  const fieldStyle = {
    width: '100%',
    padding: '11px',
    border: '1px solid #b7ddf6',
    borderRadius: '7px',
    boxSizing: 'border-box',
    fontSize: '15px'
  }

  const labelStyle = {
    display: 'block',
    marginBottom: '14px',
    fontWeight: 'bold'
  }

  const buttonStyle = {
    background: '#082f6d',
    color: 'white',
    border: 'none',
    borderRadius: '7px',
    padding: '12px 18px',
    cursor: 'pointer'
  }

  return (
    <section>
      <h2>Add Manual Reservation</h2>

      <p>
        Enter a telephone, WhatsApp or walk-in reservation.
      </p>

      <form onSubmit={handleSubmit}>
        <label style={labelStyle}>
          Guest name *
          <input
            style={fieldStyle}
            name="guestName"
            value={form.guestName}
            onChange={updateField}
            maxLength={120}
            required
          />
        </label>

        <label style={labelStyle}>
          Email address
          <input
            style={fieldStyle}
            type="email"
            name="email"
            value={form.email}
            onChange={updateField}
            maxLength={254}
          />
        </label>

        <label style={labelStyle}>
          Telephone number
          <input
            style={fieldStyle}
            type="tel"
            name="phone"
            value={form.phone}
            onChange={updateField}
            maxLength={40}
          />
        </label>

        {financeEnabled && <ManualCalendar bookings={bookings} checkIn={form.checkIn}
          checkOut={form.checkOut} select={(checkIn, checkOut) => {
            setForm(current => ({...current, checkIn, checkOut}))
            setAgreedPrice('')
            setError('')
          }} />}
        <label style={labelStyle}>
          Check-in date *
          <input
            style={fieldStyle}
            type="date"
            name="checkIn"
            value={form.checkIn}
            onChange={updateField}
            required
          />
        </label>

        <label style={labelStyle}>
          Check-out date *
          <input
            style={fieldStyle}
            type="date"
            name="checkOut"
            value={form.checkOut}
            min={form.checkIn || undefined}
            onChange={updateField}
            required
          />
        </label>

        <label style={labelStyle}>
          Number of guests *
          <select
            style={fieldStyle}
            name="guests"
            value={form.guests}
            onChange={updateField}
          >
            {[1, 2, 3, 4, 5].map((number) => (
              <option key={number} value={number}>
                {number}
              </option>
            ))}
          </select>
        </label>

        <label style={labelStyle}>
          Reservation notes
          <textarea
            style={fieldStyle}
            name="notes"
            value={form.notes}
            onChange={updateField}
            maxLength={2000}
            rows={3}
          />
        </label>

        <div className="billing-section" style={{
          padding: '16px',
          background: '#eef7fd',
          borderRadius: '8px',
          marginBottom: '18px'
        }}>
          <h3 style={{margin:0}}>Booking Summary</h3>
          <small>{nights} {nights === 1 ? 'night' : 'nights'} · {form.guests} {Number(form.guests) === 1 ? 'guest' : 'guests'}</small>

          {!pricing && !pricingError && (
            <p>Loading current pricing...</p>
          )}

          {(pricingError || quoteError) && (
            <p role="alert" style={{color: '#b00020'}}>
              {pricingError || quoteError}
            </p>
          )}

          {pricingError && <button type="button" onClick={() => {setPricingError(''); retryPricing(n => n + 1)}}>Retry pricing</button>}
          {quote && !pricingError && <>
            <Bill snapshot={agreement && {...agreement, ...deposit}} deposit={financeEnabled && !!deposit} />
            {financeEnabled && !deposit && <p role="alert">Check the agreed price and deposit under adjustments.</p>}
            {financeEnabled && !vat?.enabled && <small>VAT disabled in saved pricing</small>}
            <details className="manual-adjustments">
              <summary>{financeEnabled ? 'Adjust price, deposit and VAT settings' : 'Adjust accommodation price'}</summary>
              <p>Calculated base price: {zar(total * 100)}</p>
              {Number(form.guests) === 1 && (
                <p>Minimum nightly charge applies for two guests.</p>
              )}

              <label style={labelStyle}>
                Final agreed price (R) {vat?.enabled && '— base before VAT calculation'}
                <input
                  type="number"
                  style={fieldStyle}
                  min={0}
                  max={15000000}
                  step={1}
                  value={agreedPrice}
                  placeholder={String(total)}
                  disabled={saving}
                  onChange={event => {
                    setAgreedPrice(event.target.value)
                    setError('')
                  }}
                />
              </label>

              <p>
                Leave empty to use the calculated price,
                or enter the amount agreed with the guest. Enter R0 for complimentary accommodation.
              </p>

              {validFinalPrice && (
                <>
                  {finalPrice !== total && (
                    <p>
                      {finalPrice < total
                        ? 'Negotiated discount: '
                        : 'Additional charge: '}
                      {zar(Math.abs(total - finalPrice) * 100)}
                    </p>
                  )}

                  {vat?.enabled && <Method value={method ?? vat.method}
                    onChange={method => setOverride({version:pricingVersion, method})} />}
                  {financeEnabled && <section>
                    <h3>Required Deposit</h3>
                    <label style={labelStyle}>
                      Deposit percentage (%)
                      <input style={fieldStyle} inputMode="decimal" disabled={saving || complimentary}
                        value={!complimentary && unit === 'percentage' ? draft.text : decimal(deposit?.depositBps)}
                        onChange={e => setDraft({unit: 'percentage', text: e.target.value})} />
                    </label>
                    <label style={labelStyle}>
                      Deposit amount (ZAR)
                      <input style={fieldStyle} inputMode="decimal" disabled={saving || complimentary}
                        value={unit === 'amount' ? draft.text : decimal(deposit?.requiredDepositCents)}
                        onChange={e => setDraft({unit: 'amount', text: e.target.value})} />
                    </label>
                    {!deposit && <p role="alert">Use 0–100% or an amount within the final price, up to two decimals.</p>}
                    {complimentary && <label style={labelStyle}>
                      <input type="checkbox" name="complimentary" required disabled={saving} /> I approve complimentary accommodation
                    </label>}
                    {waiver && <>
                      <label style={labelStyle}>
                        <input type="checkbox" name="zeroApproved" required disabled={saving} /> I approve a zero-deposit exception
                      </label>
                      <label style={labelStyle}>Reason (required)
                        <input style={fieldStyle} name="reason" required maxLength={250} disabled={saving} />
                      </label>
                    </>}
                  </section>}
                </>
              )}
            </details>
            <details>
              <summary>Nightly price breakdown</summary>
              {quote.breakdown.map(night => <p key={night.date}>
                {night.date} · {night.season} · {zar(night.nightlyRate * 100)} × {night.chargeableGuests}
                {' = '}{zar(night.total * 100)}
              </p>)}
            </details>
          </>}
        </div>

        {error && (
          <p role="alert" style={{color: '#b00020'}}>
            {error}
          </p>
        )}

        <div className="billing-section" style={{display: 'flex',gap: '12px',flexWrap: 'wrap'}}>
          <button
            type="submit"
            style={buttonStyle}
            disabled={saving || vatDirty || (financeEnabled && !deposit) || !quote || !validFinalPrice || Boolean(quoteError) || Boolean(pricingError)}
          >
            {saving ? 'Saving...' : financeEnabled ? 'Save pending request' : 'Save Reservation'}
          </button>

          <button
            type="button"
            onClick={onCancel}
            disabled={saving}
            style={{
              ...buttonStyle,
              background: '#687b8f'
            }}
          >
            &#8592; Back to Dashboard
          </button>
        </div>
      </form>
    </section>
  )
}

export default ManualReservation


