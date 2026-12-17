// Offline only. Input is a JSON object of collection names -> document IDs -> fields.
// npm run finance:inventory -- path/to/redacted.json [--dry-run]
import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import {getBookedNights} from '../functions/reservations.js'
import {historicalAmount} from '../functions/ledger.js'
import {validateRates, defaultVat} from '../functions/pricing.js'

const collections = ['bookings','bookingRequests','bookingAccounts','publicAvailability','pricingSettings','seasonalPricing']
const object = value => value && typeof value === 'object' && !Array.isArray(value)

export function inventory(input, dryRun = false) {
  const counts = {}
  for (const name of collections) {
    if (!object(input?.[name]) || !Object.values(input[name]).every(object)) throw Error('Expected document map for ' + name)
    counts[name] = Object.keys(input[name]).length
  }
  const {bookings,bookingRequests,bookingAccounts,publicAvailability,pricingSettings,seasonalPricing} = input
  const issues = []
  const plan = []
  const flag = (path,reason) => issues.push({path,reason})
  const propose = (path,action,details = {}) => {
    if (dryRun) plan.push({path,action,...details})
  }
  const lookup = (map,id) => typeof id === 'string' && Object.hasOwn(map,id) ? map[id] : undefined
  const occupied = new Map()
  for (const [id,stay] of Object.entries(bookings)) {
    const path = 'bookings/' + id
    if (!['confirmed','cancelled'].includes(stay.status)) flag(path,'Unexpected status')
    if (stay.status === 'confirmed') {
      try {
        for (const night of getBookedNights(stay.checkIn,stay.checkOut)) {
          const slot = publicAvailability[night]
          if (occupied.has(night) || slot?.bookingId !== id || slot.status !== 'confirmed') flag(path,'Check availability for ' + night)
          occupied.set(night,id)
        }
      } catch { flag(path,'Invalid dates') }
    }
    if (stay.requestId && lookup(bookingRequests,stay.requestId)?.bookingId !== id) flag(path,'Broken request link')
    if (stay.accountId) {
      if (lookup(bookingAccounts,stay.accountId)?.bookingId !== id) flag(path,'Broken account link')
      continue
    }
    if (stay.financeRevision || lookup(bookingAccounts,'bookings_' + id)) flag(path,'Unlinked financial history')
    if (stay.currency != null && stay.currency !== 'ZAR') flag(path,'Review currency')
    let agreedTotalCents = null
    if (stay.agreedTotal != null) {
      try {
        if (typeof stay.agreedTotal !== 'number') throw Error()
        agreedTotalCents = historicalAmount(String(stay.agreedTotal))
      } catch { flag(path,'Invalid agreed total') }
    }
    propose(path,'Owner reconciliation required',{paymentStatus:'unknown',agreedTotalCents})
  }
  for (const [night,slot] of Object.entries(publicAvailability)) {
    if (!occupied.has(night) || occupied.get(night) !== slot.bookingId) flag('publicAvailability/' + night,'Unmatched night')
  }
  for (const [id,request] of Object.entries(bookingRequests)) {
    const path = 'bookingRequests/' + id
    if (request.accountId && lookup(bookingAccounts,request.accountId)?.requestId !== id) flag(path,'Broken request account link')
    if (request.status !== 'pending') continue
    if (request.bookingId || (!request.accountId && request.financeRevision)) flag(path,'Inconsistent pending request')
    if (request.quotation && request.quotation.grossCents / 100 !== request.quotedTotal) flag(path,'Quotation mismatch')
    if (!request.quotation && !request.accountId) {
      if (!Number.isFinite(request.quotedTotal)) flag(path,'Missing original quote')
      propose(path,'Preserve quote and confirm agreement manually')
    }
  }
  for (const [id,account] of Object.entries(bookingAccounts)) {
    if ((!account.requestId && !account.bookingId) ||
      (account.bookingId && lookup(bookings,account.bookingId)?.accountId !== id) ||
      (account.requestId && lookup(bookingRequests,account.requestId)?.accountId !== id)) {
      flag('bookingAccounts/' + id,'Unmatched account')
    }
  }
  const settings = pricingSettings.default
  try {
    validateRates(settings,Object.values(seasonalPricing))
    if (!settings.version) propose('pricingSettings/default','Version on approved save',
      {nightlyRate:settings.nightlyRate,vat:settings.vat ?? defaultVat})
  } catch { flag('pricingSettings/default','Review rates and seasonal periods') }
  return {counts,issues,...(dryRun ? {dryRun:true,plan} : {})}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [file,option,...extra] = process.argv.slice(2)
  if (!file || extra.length || (option && option !== '--dry-run')) throw Error('Expected snapshot.json [--dry-run]')
  const report = inventory(JSON.parse(readFileSync(file,'utf8')),option === '--dry-run')
  console.log(JSON.stringify(report,null,2))
  if (report.issues.length) process.exitCode = 1
}
