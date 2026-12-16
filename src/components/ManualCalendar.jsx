import {useState} from 'react'
import {isNightBlocked, isStayBlocked} from '../utils/bookingAvailability.js'
import './BookingModal.css'

export default function ManualCalendar({bookings, checkIn, checkOut, select}) {
  const [month, setMonth] = useState(() => new Date())
  const year = month.getFullYear()
  const index = month.getMonth()
  const start = (new Date(year, index, 1).getDay() + 6) % 7
  const days = new Date(year, index + 1, 0).getDate()
  const move = step => setMonth(new Date(year, index + step, 1))
  return <div className="booking-calendar" style={{maxWidth: 430, marginBottom: 16}}>
    <div className="booking-month-header">
      <button type="button" aria-label="Previous month" onClick={() => move(-1)}>&#10094;</button>
      <strong>{month.toLocaleDateString('en-ZA', {month: 'long', year: 'numeric'})}</strong>
      <button type="button" aria-label="Next month" onClick={() => move(1)}>&#10095;</button>
    </div>
    <div className="booking-calendar-grid">
      {['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map(day => <strong key={day}>{day}</strong>)}
      {Array.from({length: start}, (_, i) => <span key={i} />)}
      {Array.from({length: days}, (_, i) => {
        const date = new Date(Date.UTC(year, index, i + 1)).toISOString().slice(0, 10)
        const leaving = checkIn && !checkOut && date > checkIn
        const blocked = leaving ? isStayBlocked(bookings, checkIn, date)
          || Date.parse(date) - Date.parse(checkIn) > 30 * 86400000 : isNightBlocked(bookings, date)
        const selected = date === checkIn || date === checkOut
        const range = checkIn && date > checkIn && date < checkOut
        return <button key={date} type="button" aria-label={date} aria-pressed={selected}
          className={'booking-date ' + (selected ? 'selected' : range ? 'in-range' : blocked ? 'past' : '')}
          disabled={blocked} onClick={() => select(leaving ? checkIn : date, leaving ? date : '')}>
          {i + 1}
        </button>
      })}
    </div>
    <small>{checkIn && !checkOut ? 'Select departure' : 'Select arrival'}</small>
  </div>
}
