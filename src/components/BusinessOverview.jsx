import {useEffect, useMemo, useRef, useState} from 'react'
import {financeEnabled} from '../firebase.js'
import {accountFor, awaitingPayment, businessOverview} from '../utils/businessOverview.js'
import {zar} from '../utils/zar.js'
import FinancialStatus from './FinancialStatus.jsx'
import './BusinessOverview.css'

const icons = {
  house: 'M3 11 12 3l9 8M5 10v11h14V10M10 21v-7h4v7',
  calendar: 'M3 5h18v16H3zM7 3v4m10-4v4M3 10h18M8 15h2m4 0h2',
  wallet: 'M21 7H5a2 2 0 0 1 0-4h13v4M3 5v13a2 2 0 0 0 2 2h16V7m0 5h-6v4h6',
  mail: 'M3 5h18v14H3zM3 6l9 7 9-7',
  guest: 'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0M4 21a8 7 0 0 1 16 0'
}

function Card({title, icon, children}) {
  return <article className="overview-card" aria-label={title}>
    <h3><svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={icons[icon]}/>
    </svg>{title}</h3>
    {children}
  </article>
}

function Count({label, value}) {
  return <div className="overview-line"><span>{label}</span><b>{value}</b></div>
}

export default function BusinessOverview({bookings, pending, balances, today, formatDate, loading, error}) {
  const [offset, setOffset] = useState(0)
  const rail = useRef(null)
  const [position, setPosition] = useState({index: 0, last: 0})
  const data = useMemo(() => businessOverview(bookings, pending, balances, today, offset),
    [bookings, pending, balances, today, offset])
  const {tonight, upcoming, month, checking} = data

  useEffect(() => {
    const node = rail.current
    function measure() {
      const step = node.children[1].offsetLeft - node.children[0].offsetLeft
      if (!step) return
      const last = Math.round((node.scrollWidth - node.clientWidth) / step)
      const index = Math.max(0, Math.min(last, Math.round(node.scrollLeft / step)))
      setPosition(old => old.index === index && old.last === last ? old : {index, last})
    }
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    node.addEventListener('scroll', measure)
    return () => { observer.disconnect(); node.removeEventListener('scroll', measure) }
  }, [])

  function move(direction) {
    const node = rail.current
    const step = node.children[1].offsetLeft - node.children[0].offsetLeft
    node.scrollTo({left: (position.index + direction) * step})
  }

  function awaiting(list) {
    if (!financeEnabled) return 'Unavailable'
    const values = list.map(booking => awaitingPayment(booking, balances))
    if (values.includes(undefined)) return '…'
    return values.includes(null) ? 'Unknown' : values.filter(Boolean).length
  }

  function amount(value) {
    if (!financeEnabled) return 'Unavailable'
    if (checking) return 'Checking…'
    return value == null ? 'Unavailable' : zar(value)
  }

  const unavailable = error ? <p>Booking data unavailable.</p> : loading ? <p>Loading bookings…</p> : null
  return <section className="overview" aria-labelledby="overview-title">
    <div className="overview-heading">
      <h2 id="overview-title">Business Overview</h2>
      <span className="overview-dots" aria-hidden="true">
        {Array.from({length:position.last+1}, (_,i) => <i key={i} className={position.index===i?'current':''}/>)}
      </span>
      <button type="button" aria-label="Previous overview card" disabled={!position.index} onClick={() => move(-1)}>‹</button>
      <button type="button" aria-label="Next overview card" disabled={position.index===position.last} onClick={() => move(1)}>›</button>
    </div>
    <div className="overview-rail" ref={rail} tabIndex={0} role="group" aria-label="Business overview cards">
      <Card title="Today’s Occupancy" icon="house">
        {unavailable || <>
          <strong className={'tonight ' + (tonight ? 'occupied' : '')}>{tonight ? 'Occupied' : 'Available'} tonight</strong>
          <Count label="The Cottage" value={(tonight ? tonight.guests ?? 'Unknown' : 0) + (tonight?.guests === 1 ? ' guest' : ' guests')}/>
          {tonight && <Count label="Departure" value={formatDate(tonight.checkOut)}/>}
          <Count label="Next arrival" value={upcoming ? formatDate(upcoming.checkIn) : 'None booked'}/>
        </>}
      </Card>
      <Card title="Monthly Bookings" icon="calendar">
        <div className="overview-month">
          <button type="button" aria-label="Previous overview month" onClick={()=>setOffset(n=>n-1)}>‹</button>
          <strong aria-live="polite">{month}</strong>
          <button type="button" aria-label="Next overview month" onClick={()=>setOffset(n=>n+1)}>›</button>
        </div>
        {unavailable || (data.invalidDates ? <p>Check reservation dates.</p> : <>
          <div className="overview-stats">
            <Count label="Confirmed" value={data.confirmed}/><Count label="Pending" value={data.pending}/>
            <Count label="Nights booked" value={data.nights}/><Count label="Available" value={data.available}/>
          </div>
          <Count label="Occupancy" value={data.occupancy + '%'}/>
          <progress aria-label="Monthly occupancy" max="100" value={data.occupancy}/>
        </>)}
      </Card>
      <Card title="Monthly Finances" icon="wallet">
        <strong>{month}</strong>
        {unavailable || <>
          <div className="overview-money">Net received<strong>{amount(data.received)}</strong></div>
          <div className="overview-money due">Outstanding on confirmed stays<strong>{amount(data.outstanding)}</strong></div>
          {financeEnabled && !checking && data.received == null && <small>Incomplete payment history or dates.</small>}
        </>}
      </Card>
      <Card title="Booking Requests" icon="mail">
        {unavailable || <>
          <div className="overview-total"><strong>{pending.length}</strong> pending confirmation</div>
          <Count label="Of these, awaiting payment" value={awaiting(pending)}/>
          <Count label="Confirmed, balance due" value={awaiting(bookings.filter(b=>b.status==='confirmed'))}/>
        </>}
      </Card>
      <Card title="Upcoming Reservations" icon="guest">
        {unavailable || (upcoming ? <>
          <strong className="next-guest">{upcoming.guestName || 'Guest'}</strong>
          <Count label="Arrival" value={formatDate(upcoming.checkIn)}/>
          <Count label="Departure" value={formatDate(upcoming.checkOut)}/>
          <Count label="Guests" value={upcoming.guests ?? 'Unknown'}/>
          <FinancialStatus account={financeEnabled ? accountFor(upcoming, balances) : null} compact/>
        </> : <p>No upcoming stays yet. Your next confirmed guest will appear here.</p>)}
      </Card>
    </div>
  </section>
}
