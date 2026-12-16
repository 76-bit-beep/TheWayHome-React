export function paymentHistory(account) {
  const reversed = new Set(account.history.map(item => item.reverses).filter(Boolean))
  return account.history.map(item => {
    const day = item.receivedOn || new Date(Date.parse(item.date) + 7200000).toISOString().slice(0, 10)
    const label = item.amountCents < 0 ? 'Reversal'
      : item.amountCents === account.agreedTotalCents ? 'Full payment'
      : item.settled ? 'Final payment'
      : item.depositChange > 0 ? 'Deposit received' : 'Additional payment'
    return {...item, day, label, reversed: reversed.has(item.id)}
  }).sort((a, b) => a.day.localeCompare(b.day) || a.date.localeCompare(b.date))
}
