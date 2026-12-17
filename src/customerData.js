import {addDoc, collection, doc, getDocsFromServer, onSnapshot, serverTimestamp} from 'firebase/firestore'
import {db, financeEnabled, requireLocalWrites} from './firebase.js'
import {finance} from './utils/adminFinance.js'
import {terms, validateRates} from '../functions/pricing.js'
export {loadPricing} from './utils/pricing.js'

export function watchRate(setRate) {
  return onSnapshot(doc(db, 'pricingSettings', 'default'), {includeMetadataChanges:true}, snapshot => {
    if (snapshot.metadata.fromCache) return setRate(null)
    try {
      const settings = snapshot.data()
      validateRates(settings, [])
      if (!financeEnabled && settings.vat?.enabled) return setRate(null)
      setRate(terms(settings.nightlyRate, settings.vat).grossCents)
    } catch { setRate(null) }
  }, () => setRate(null))
}

export function watchPricing(refresh, fail) {
  if (financeEnabled) return onSnapshot(doc(db,'pricingSettings','default'), refresh, fail)
  refresh()
}

const availability = () => collection(db, 'publicAvailability')
const confirmed = snapshot => new Set(snapshot.docs
  .filter(item => item.data().status === 'confirmed').map(item => item.id))

export function watchAvailability(update, fail, homepage = false) {
  if (homepage) return onSnapshot(availability(), {includeMetadataChanges:true}, snapshot =>
    update(new Set(snapshot.docs.map(item => item.id)), snapshot.metadata.fromCache), fail)
  return onSnapshot(availability(), snapshot => update(confirmed(snapshot)), fail)
}

export async function latestAvailability() {
  return confirmed(await getDocsFromServer(availability()))
}

export function submitRequest(guest, price) {
  if (financeEnabled) return finance({type:'request', ...guest, snapshot:price.snapshot})
  requireLocalWrites()
  return addDoc(collection(db, 'bookingRequests'), {
    ...guest, quotedTotal:price.total, currency:price.currency, nights:price.nights,
    minimumStay:1, priceBreakdown:price.breakdown, status:'pending', createdAt:serverTimestamp()
  })
}
