import {DEFAULT_PRICING, defaultVat, terms} from '../functions/pricing.js'

// This build has no SDK, credentials, persistent state or submission transport.
const settings = {...DEFAULT_PRICING, nightlyRate:400, depositBps:5000, vat:{...defaultVat, enabled:false}}
const blocked = new Set()
const today = new Date()
for (let offset=0; offset<24; offset++) {
  const month = new Date(today.getFullYear(), today.getMonth()+offset, 1)
  const key = month.getFullYear()+'-'+String(month.getMonth()+1).padStart(2,'0')
  for (const day of ['08','09','18','19','20','26']) blocked.add(key+'-'+day)
}

export async function loadPricing() {
  return {settings, seasons:[]}
}

export function watchRate(update) {
  update(terms(settings.nightlyRate,settings.vat).grossCents)
}

export function watchPricing(refresh) {
  refresh()
}

export function watchAvailability(update) {
  update(new Set(blocked),false)
  return () => {}
}

export async function latestAvailability() {
  return new Set(blocked)
}

// The form still validates and rechecks the quote. Nothing leaves the page.
export async function submitRequest() {}
