const currency = new Intl.NumberFormat('en-GB',{minimumFractionDigits:2,maximumFractionDigits:2})
const calendar = new Intl.DateTimeFormat('en-GB',{timeZone:'UTC',day:'numeric',month:'long',year:'numeric'})
export const money = cents => (cents<0?'-R':'R')+currency.format(Math.abs(cents)/100)
export const longDate = day => day ? calendar.format(new Date(day+'T00:00:00Z')) : 'Date unknown'
