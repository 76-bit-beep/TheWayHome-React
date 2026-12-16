import Bill from './Bill.jsx'
import {useEffect, useState} from 'react'
import {finance} from '../utils/adminFinance.js'
import {defaultVat, terms} from '../../functions/pricing.js'
import {decimal, hundredths} from '../utils/depositInput.js'

export function Method({value, onChange}) {
  return <label className="price-method">VAT pricing method
    <select value={value} onChange={event => onChange(event.target.value)}>
      <option value="exclusive">VAT exclusive</option>
      <option value="inclusive">VAT inclusive</option>
    </select>
  </label>
}

export default function VatSettings({settings, refresh, dirty, setDirty, locked}) {
  const vat = settings.vat ?? defaultVat
  const [enabled, enable] = useState(vat.enabled)
  const [rate, setRate] = useState(decimal(vat.bps))
  const [method, setMethod] = useState(vat.method)
  const [registration, setRegistration] = useState(null)
  const [savedRegistration, setSavedRegistration] = useState('')
  const [message, setMessage] = useState('')
  const [saving, save] = useState(false)
  const bps = hundredths(rate)
  const preview = terms(Number(settings.nightlyRate) * 4, {enabled, bps, method})
  useEffect(() => {
    let active = true
    finance({type:'readVat'}).then(data => {
      if (!active) return
      if (data.version !== (settings.version ?? null)) setMessage('Pricing changed. Reload before editing.')
      else {setRegistration(data.registration); setSavedRegistration(data.registration)}
    }).catch(() => { if (active) setMessage('VAT settings unavailable. Reload to retry.') })
    return () => {active = false}
  }, [settings.version])
  async function submit(event) {
    event.preventDefault()
    const approved = enabled && window.confirm('I have verified the VAT registration and approve enabling VAT for new local quotations.')
    if (enabled && !approved) return
    save(true)
    try {
      await finance({type:'vat', version:settings.version ?? null, enabled, bps, method, registration, approved})
      await refresh()
    } catch (error) {
      setMessage(error.message)
    } finally { save(false) }
  }
  return <form onSubmit={submit} onChange={() => setDirty(true)}>
      {(!settings.version || locked) && <p>Save the standard price before editing VAT.</p>}
      <fieldset disabled={!settings.version || locked || registration === null || saving}
        style={{border:0, padding:0, margin:0, minWidth:0}}>
      <label><input type="checkbox" checked={enabled} onChange={event => enable(event.target.checked)} /> Enable VAT</label>
      <div className="pricing-fields">
        <label>VAT percentage<input inputMode="decimal" value={rate} onChange={event => setRate(event.target.value)} required /></label>
        <label>Business VAT registration number<input value={registration ?? ''} required={enabled}
          pattern="4[0-9]{9}" title="10 digits starting with 4" onChange={event => setRegistration(event.target.value.trim())} /></label>
        <Method value={method} onChange={setMethod} />
      </div>
      <h4>Two guests for two standard nights</h4>
      <Bill snapshot={preview} />
      <button className="pricing-button" disabled={!preview || !dirty}>Save Settings</button>
      {dirty && <button type="button" className="pricing-secondary-button" onClick={() => {
        enable(vat.enabled)
        setMethod(vat.method)
        setRate(decimal(vat.bps))
        setRegistration(savedRegistration)
        setMessage('')
        setDirty(false)
      }}>Discard changes</button>}
      </fieldset>
      {message && <p role="alert">{message}</p>}
  </form>
}
