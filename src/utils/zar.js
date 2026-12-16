const format = new Intl.NumberFormat('en-GB', {minimumFractionDigits: 2, maximumFractionDigits: 2})

export function zar(cents) {
  return (cents < 0 ? '−R' : 'R') + format.format(Math.abs(cents) / 100)
}
