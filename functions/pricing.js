import {defaultDepositBps, requirement} from './deposit.js'

export const DEFAULT_PRICING = {nightlyRate: 400, minimumStay: 1, currency: 'ZAR'}
export const defaultVat = {enabled: false, bps: 1500, method: 'exclusive'}

export function validVat(vat) {
  return vat && typeof vat.enabled === 'boolean' && Number.isInteger(vat.bps)
    && vat.bps > 0 && vat.bps <= 10000 && ['exclusive', 'inclusive'].includes(vat.method)
}

export function validateRates(settings, seasons) {
  const validRate = rate => Number.isInteger(rate) && rate > 0 && rate <= 100000
  if (!settings || settings.currency !== 'ZAR' || !validRate(settings.nightlyRate)
    || (settings.version != null && !settings.vat)
    || (settings.vat !== undefined && !validVat(settings.vat))
    || seasons.some(item => !validRate(item.nightlyRate) || !item.name?.trim()
      || parseDate(item.endDate) < parseDate(item.startDate))) throw Error('Invalid pricing configuration')
}

// Round once per agreement. An inclusive amount is already gross.
export function terms(base, vat = defaultVat, version = null, method = vat.method) {
  if (!Number.isInteger(base) || base < 0 || base > 15000000 || !validVat(vat)
    || !['inclusive','exclusive'].includes(method) || (!vat.enabled && method !== vat.method)) return null
  const baseCents = base * 100
  const divisor = method === 'exclusive' ? 10000 : 10000 + vat.bps
  const vatCents = vat.enabled ? Math.floor((baseCents * vat.bps + Math.floor(divisor / 2)) / divisor) : 0
  const grossCents = baseCents + (method === 'exclusive' ? vatCents : 0)
  const deposit = requirement(grossCents, 'percentage', grossCents ? defaultDepositBps : 0)
  if (!deposit) return null
  return {baseCents, netCents: grossCents - vatCents, grossCents, vatCents,
    enabled: vat.enabled, bps: vat.bps, method, version, ...deposit}
}

export function quotation(checkIn, checkOut, guests, settings, seasons) {
  validateRates(settings, seasons)
  const price = calculateBookingPrice(checkIn, checkOut, guests, settings, seasons)
  const snapshot = terms(price.total, settings.vat, settings.version)
  if (!snapshot) throw Error('Total outside the supported range')
  if (settings.depositBps != null) {
    const deposit = requirement(snapshot.grossCents,'percentage',settings.depositBps)
    if (!deposit?.requiredDepositCents) throw Error('Invalid default deposit')
    Object.assign(snapshot,deposit)
  }
  // Allocate rounding differences across nights so their sum matches the agreement.
  let runningBase = 0
  let runningGross = 0
  for (const night of price.breakdown) {
    runningBase += night.total
    const next = terms(runningBase, settings.vat).grossCents
    night.grossCents = next - runningGross
    runningGross = next
  }
  return {...price, snapshot}
}

// VALIDATE AND PARSE DATE

function parseDate(value) {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value)
  ) {
    throw new Error('Invalid booking date.')
  }

  const date = new Date(`${value}T00:00:00Z`)

  if (
    Number.isNaN(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value
  ) {
    throw new Error('Invalid booking date.')
  }

  return date
}

// CALCULATE BOOKING PRICE

export function calculateBookingPrice(
  checkIn,
  checkOut,
  guests,
  settings = DEFAULT_PRICING,
  seasons = []
) {
  const start = parseDate(checkIn)
  const end = parseDate(checkOut)
  const guestCount = Number(guests)

  const nights = (end - start) / 86400000

  if (nights < 1 || nights > 30) {
    throw new Error('Bookings must be 1 to 30 nights.')
  }

  if (
    !Number.isInteger(guestCount) ||
    guestCount < 1 ||
    guestCount > 5
  ) {
    throw new Error('Bookings must have 1 to 5 guests.')
  }

  const breakdown = []
  let total = 0
  const minimumStay = 1

  const current = new Date(start)

  while (current < end) {
    const date = current.toISOString().slice(0, 10)

    const matchingSeasons = seasons.filter(
      season =>
        date >= season.startDate &&
        date <= season.endDate
    )

    // Shorter periods take priority over longer periods.
    // This allows individual dates to override seasons.

    matchingSeasons.sort((a, b) => {
      const durationA =
        parseDate(a.endDate) - parseDate(a.startDate)

      const durationB =
        parseDate(b.endDate) - parseDate(b.startDate)

      return durationA - durationB
    })

    if (
      matchingSeasons.length > 1 &&
      (
        parseDate(matchingSeasons[0].endDate) -
        parseDate(matchingSeasons[0].startDate)
      ) === (
        parseDate(matchingSeasons[1].endDate) -
        parseDate(matchingSeasons[1].startDate)
      )
    ) {
      throw new Error(`Conflicting pricing for ${date}.`)
    }

    const activePricing =
      matchingSeasons[0] || settings

    const nightlyRate = activePricing.nightlyRate
    const chargeableGuests = Math.max(2, guestCount)
    const nightlyTotal = nightlyRate * chargeableGuests



    total += nightlyTotal

    breakdown.push({
      date,
      nightlyRate,
      guests: guestCount,
      chargeableGuests: chargeableGuests,
      total: nightlyTotal,
      season: activePricing.name || 'Standard rate'
    })

    current.setUTCDate(current.getUTCDate() + 1)
  }

  return {
    nights,
    guests: guestCount,
    total,
    currency: 'ZAR',
    minimumStay,
    meetsMinimumStay: nights >= minimumStay,
    breakdown
  }
}
