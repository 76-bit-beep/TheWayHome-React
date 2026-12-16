import {AdminAccordion, Option} from './AdminAccordion.jsx'
import {defaultVat} from '../../functions/pricing.js'
import {zar} from '../utils/zar.js'
import VatSettings from './VatSettings.jsx'
import {financeEnabled} from '../firebase.js'

import { useEffect, useState } from 'react'

import {
  DEFAULT_PRICING,
  loadPricing,
  saveDefaultPricing,
  saveSeasonalPricing,
  deleteSeasonalPricing
} from '../utils/pricing.js'

import './PricingManagement.css'

const EMPTY_SEASON = {
  name: '',
  startDate: '',
  endDate: '',
  nightlyRate: 400,
  minimumStay: 1
}

export default function PricingManagement({vatDirty, setVatDirty}) {
  const [settings, setSettings] = useState({
    ...DEFAULT_PRICING
  })

  const [savedRate, setSavedRate] = useState(null)
  const [seasons, setSeasons] = useState([])
  const [season, setSeason] = useState({
    ...EMPTY_SEASON
  })

  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [showForm, setShowForm] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  // LOAD PRICING

  function applyPricing(result) {
    setSettings(result.settings)
    setSavedRate(result.settings.nightlyRate)

    setSeasons(
      result.seasons.sort((a, b) =>
        a.startDate.localeCompare(b.startDate)
      )
    )
  }

  function refreshPricing() {
    return loadPricing(undefined, true).then(applyPricing)
  }

  useEffect(() => {
    loadPricing(undefined, true).then(applyPricing)
      .catch(err => {
        console.error(err)
        setError('Unable to load pricing settings.')
      })
      .finally(() => setLoading(false))
  }, [])

  // SAVE DEFAULT SETTINGS

  async function handleSaveDefault(event) {
    event.preventDefault()

    setSaving(true)
    setMessage('')
    setError('')

    try {
      await saveDefaultPricing(settings)
      await refreshPricing()

      setMessage('Default pricing saved successfully.')
    } catch (err) {
      console.error(err)
      setError('Unable to save default pricing.')
    } finally {
      setSaving(false)
    }
  }

  // SAVE SEASON

  async function handleSaveSeason(event) {
    event.preventDefault()

    setMessage('')
    setError('')

    if (!season.name.trim()) {
      setError('Please enter a season name.')
      return
    }

    if (season.endDate < season.startDate) {
      setError('End date cannot be before start date.')
      return
    }

    const duration = item =>
      Date.parse(item.endDate) -
      Date.parse(item.startDate)

    const conflict = seasons.some(existing =>
      existing.id !== season.id &&
      season.startDate <= existing.endDate &&
      season.endDate >= existing.startDate &&
      duration(existing) === duration(season)
    )

    if (conflict) {
      setError(
        'This period conflicts with another equally specific pricing period.'
      )
      return
    }

    setSaving(true)

    try {
      await saveSeasonalPricing(season, settings.version)
      await refreshPricing()

      setSeason({ ...EMPTY_SEASON })
      setShowForm(false)
      setMessage('Seasonal pricing saved successfully.')
    } catch (err) {
      console.error(err)
      setError('Unable to save seasonal pricing.')
    } finally {
      setSaving(false)
    }
  }

  // EDIT SEASON

  function handleEdit(item) {
    setSeason({ ...item })
    setShowForm(true)
    setMessage('')
    setError('')
  }

  // DELETE SEASON

  async function handleDelete(item) {
    const confirmed = window.confirm(
      `Delete pricing period "${item.name}"?`
    )

    if (!confirmed) return

    setSaving(true)
    setMessage('')
    setError('')

    try {
      await deleteSeasonalPricing(item.id, settings.version)
      await refreshPricing()

      setSeason({ ...EMPTY_SEASON })
      setShowForm(false)
      setMessage('Pricing period deleted.')
    } catch (err) {
      console.error(err)
      setError('Unable to delete pricing period.')
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return <p>Loading pricing settings...</p>
  }

  const vat = settings.vat ?? defaultVat
  const vatSummary = [vat.enabled ? 'Enabled' : 'Disabled', vat.bps / 100 + '%',
    'VAT ' + vat.method].join(' · ')
  const rateSummary = savedRate == null ? 'Rate unavailable' : financeEnabled && !settings.version
    ? 'Save a standard rate to start' : zar(savedRate * 100) + ' per person per night'

  return (
    <section className="pricing-management">
      {message && !vatDirty && (
        <div className="pricing-success" role="status">
          {message}
        </div>
      )}

      {error && (
        <div className="pricing-error" role="alert">
          {error}
        </div>
      )}

      {vatDirty && <p role="alert">VAT preview only. Save Settings to apply your changes.</p>}
      <AdminAccordion>
        <Option title="Standard Pricing" summary={rateSummary}>
          <fieldset disabled={vatDirty}>
            <p>One-night stays are allowed. Standard and seasonal rates have a minimum charge of two guests per night.</p>
            <form onSubmit={handleSaveDefault}>

              <div className="pricing-fields">

                <label>
                  Nightly rate (R)

                  <input
                    type="number"
                    min="1"
                    max="100000"
                    step="1"
                    required
                    value={settings.nightlyRate}
                    onChange={event =>
                      setSettings({
                        ...settings,
                        nightlyRate: event.target.value
                      })
                    }
                  />
                </label>

              </div>

              <button
                type="submit"
                className="pricing-button"
                disabled={saving}
              >
                Save Standard Pricing
              </button>

            </form>
          </fieldset>
        </Option>
        <Option title="Seasonal Pricing" summary={seasons.length + (seasons.length === 1 ? ' pricing period' : ' pricing periods')}>
          <fieldset disabled={vatDirty}>
            <p>Set rates per person per night for a season or a single date.</p>
            <button
              type="button"
              className="pricing-button"
              disabled={saving}
              onClick={() => {
                setSeason({ ...EMPTY_SEASON })
                setShowForm(true)
                setError('')
                setMessage('')
              }}
            >
              + Add Pricing Period
            </button>

            {showForm && (

              <form
                className="pricing-season-form"
                onSubmit={handleSaveSeason}
              >

                <h3>
                  {season.id
                    ? 'Edit Pricing Period'
                    : 'New Pricing Period'}
                </h3>

                <label>
                  Period name

                  <input
                    type="text"
                    placeholder="e.g. Christmas Holidays"
                    maxLength="100"
                    required
                    value={season.name}
                    onChange={event =>
                      setSeason({
                        ...season,
                        name: event.target.value
                      })
                    }
                  />
                </label>

                <div className="pricing-fields">

                  <label>
                    Start date

                    <input
                      type="date"
                      required
                      value={season.startDate}
                      onChange={event =>
                        setSeason({
                          ...season,
                          startDate: event.target.value
                        })
                      }
                    />
                  </label>

                  <label>
                    End date (inclusive)

                    <input
                      type="date"
                      required
                      min={season.startDate}
                      value={season.endDate}
                      onChange={event =>
                        setSeason({
                          ...season,
                          endDate: event.target.value
                        })
                      }
                    />
                  </label>

                  <label>
                    Nightly rate (R)

                    <input
                      type="number"
                      min="1"
                      max="100000"
                      step="1"
                      required
                      value={season.nightlyRate}
                      onChange={event =>
                        setSeason({
                          ...season,
                          nightlyRate: event.target.value
                        })
                      }
                    />
                  </label>

                </div>

                <div className="pricing-actions">

                  <button
                    type="submit"
                    className="pricing-button"
                    disabled={saving}
                  >
                    Save Pricing Period
                  </button>

                  <button
                    type="button"
                    className="pricing-secondary-button"
                    disabled={saving}
                    onClick={() => {
                      setShowForm(false)
                      setSeason({ ...EMPTY_SEASON })
                      setError('')
                    }}
                  >
                    &#8592; Back to Pricing
                  </button>

                </div>

              </form>

            )}

            {/* EXISTING SEASONS */}

            <div className="pricing-season-list">

              {seasons.length === 0 && (
                <p>No seasonal pricing periods configured.</p>
              )}

              {seasons.map(item => (

                <div
                  className="pricing-season-item"
                  key={item.id}
                >

                  <div>

                    <h4>{item.name}</h4>

                    <p>
                      {item.startDate} to {item.endDate}
                    </p>

                    <p>
                      <strong>{zar(item.nightlyRate * 100)}</strong>
                      {' per person, per night'}
                    </p>

                  </div>

                  <div className="pricing-actions">

                    <button
                      type="button"
                      className="pricing-secondary-button"
                      disabled={saving}
                      onClick={() => handleEdit(item)}
                    >
                      Edit
                    </button>

                    <button
                      type="button"
                      className="pricing-delete-button"
                      disabled={saving}
                      onClick={() => handleDelete(item)}
                    >
                      Delete
                    </button>

                  </div>

                </div>

              ))}

            </div>
          </fieldset>
        </Option>
        {financeEnabled && <Option title="VAT Settings" summary={vatSummary}>
          <VatSettings key={settings.version} settings={settings} dirty={vatDirty}
            setDirty={setVatDirty} locked={saving || Number(settings.nightlyRate) !== savedRate}
            refresh={async () => {
              await refreshPricing()
              setVatDirty(false)
              setMessage('VAT settings saved.')
              setError('')
            }} />
        </Option>}
      </AdminAccordion>
    </section>
  )
}
