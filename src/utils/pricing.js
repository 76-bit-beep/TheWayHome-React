
import {
  collection,
  doc,
  getDocFromServer,
  getDocsFromServer,
  setDoc,
  addDoc,
  deleteDoc,
  updateDoc
} from 'firebase/firestore'

import {db, financeEnabled, requireLocalWrites} from '../firebase.js'

import {DEFAULT_PRICING, validateRates} from '../../functions/pricing.js'
export {DEFAULT_PRICING, calculateBookingPrice, quotation} from '../../functions/pricing.js'
import {finance} from './adminFinance.js'


export async function loadPricing(database = db, setup = false) {
  const [settingsSnapshot, seasonsSnapshot] =
    await Promise.all([
      getDocFromServer(
        doc(database, 'pricingSettings', 'default')
      ),
      getDocsFromServer(
        collection(database, 'seasonalPricing')
      )
    ])

  const settings = settingsSnapshot.exists()
    ? settingsSnapshot.data()
    : setup ? {...DEFAULT_PRICING} : null

  const seasons = seasonsSnapshot.docs.map(item => ({
    ...item.data(),
    id: item.id
  }))

  if (!settings) {
    throw Object.assign(new Error('Standard pricing has not been saved.'), {code:'pricing/missing'})
  }
  validateRates(settings, seasons)
  if (!financeEnabled && settings.vat?.enabled) throw Error('VAT processing is unavailable in this environment.')
  return { settings, seasons }
}

// SAVE DEFAULT PRICING

export async function saveDefaultPricing(settings) {
  if (financeEnabled) return finance({type:'standard', version: settings.version ?? null, rate:Number(settings.nightlyRate)})
  requireLocalWrites()
  await setDoc(
    doc(db, 'pricingSettings', 'default'),
    {
      nightlyRate: Number(settings.nightlyRate),
      minimumStay: 1,
      currency: 'ZAR'
    }
  )
}

// ADD OR UPDATE SEASONAL PRICING

export async function saveSeasonalPricing(season, version = null) {
  const data = {
    name: season.name.trim(),
    startDate: season.startDate,
    endDate: season.endDate,
    nightlyRate: Number(season.nightlyRate),
    minimumStay: 1
  }

  if (financeEnabled) return finance({type:'period', version, id:season.id || null, period:data})
  requireLocalWrites()
  if (season.id) {
    await updateDoc(
      doc(db, 'seasonalPricing', season.id),
      data
    )
  } else {
    await addDoc(
      collection(db, 'seasonalPricing'),
      data
    )
  }
}

// DELETE SEASONAL PRICING

export async function deleteSeasonalPricing(id, version = null) {
  if (financeEnabled) return finance({type:'removePeriod', version, id})
  requireLocalWrites()
  await deleteDoc(
    doc(db, 'seasonalPricing', id)
  )
}
