export function paymentHistory(account) {
  const reversed = new Set(account.history.map(item => item.reverses).filter(Boolean))
  return account.history.map(item => {
    const day = item.refundedOn || item.receivedOn || (item.historical ? null
      : new Date(Date.parse(item.date) + 7200000).toISOString().slice(0, 10))
    const label = item.type === 'refund' ? 'Refund'
      : item.type === 'opening' ? 'Historical opening balance'
      : item.historical ? 'Historical payment'
      : item.amountCents < 0 ? 'Reversal'
      : item.amountCents === account.agreedTotalCents ? 'Full payment'
      : item.settled ? 'Final payment'
      : item.depositChange > 0 ? 'Deposit received' : 'Additional payment'
    return {...item, day, label, reversed: reversed.has(item.id)}
  }).sort((a, b) => (a.day ?? 'unknown').localeCompare(b.day ?? 'unknown')
    || a.date.localeCompare(b.date) || (a.sequence ?? 0) - (b.sequence ?? 0))
}
