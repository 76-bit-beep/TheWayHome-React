import BusinessSettings from './BusinessSettings.jsx'
import Invoices from './Invoices.jsx'
import {zar} from '../utils/zar.js'
import './AdminDashboard.css'
import {useEffect, useMemo, useState} from 'react'
import {collection, doc, onSnapshot, deleteDoc} from 'firebase/firestore'
import {
  acceptBookingRequest,
  verifyBookingPrice,
  deleteConfirmedReservation
} from '../utils/availabilityFirestore'
import {signOut} from 'firebase/auth'
import {auth} from '../firebaseAuth.js'
import {db, financeEnabled, ownerReview, productionFinance, requireLocalWrites} from '../firebase.js'
import FinancialStatus from './FinancialStatus.jsx'
import PaymentPanel from './PaymentPanel.jsx'
import ManualReservation from './ManualReservation.jsx'
import PricingManagement from './PricingManagement.jsx'
import {quotation} from '../utils/pricing.js'

const styles = {
  page: {
    maxWidth: '1100px',
    margin: '35px auto',
    padding: '20px',
    fontFamily: 'Arial, sans-serif',
    color: '#082f6d'
  },
  header: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: '20px',
    flexWrap: 'wrap',
    marginBottom: '25px'
  },
  card: {
    background: '#fff',
    border: '1px solid #b7ddf6',
    borderRadius: '14px',
    padding: '20px',
    marginBottom: '22px',
    boxShadow: '0 3px 10px #00589b12'
  },
  button: {
    background: '#082f6d',
    color: '#fff',
    border: 'none',
    borderRadius: '7px',
    padding: '10px 16px',
    cursor: 'pointer'
  },
  calendar: {
    display: 'grid',
    gridTemplateColumns: 'repeat(7,minmax(0,1fr))',
    gap: '5px'
  },
  day: {
    minHeight: '65px',
    padding: '8px 4px',
    borderRadius: '7px',
    border: '1px solid #d5e5ef',
    background: '#f2f8fc',
    color: '#082f6d',
    cursor: 'pointer'
  },
  notification: {
    padding: '16px',
    border: '1px solid #f1d18a',
    background: '#fffaf0',
    borderRadius: '10px',
    marginBottom: '12px'
  }
}

const parseDate = (value) => {
  if (typeof value !== 'string') return null

  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return null
  }

  const date = new Date(`${value}T12:00:00Z`)

  if (Number.isNaN(date.getTime())) return null

  return date.toISOString().slice(0, 10) === value
    ? date
    : null
}

const dateKey = (year, month, day) => {
  return [
    year,
    String(month + 1).padStart(2, '0'),
    String(day).padStart(2, '0')
  ].join('-')
}

const formatDate = (value) => {
  const date = parseDate(value)

  if (!date) return 'Not specified'

  return date.toLocaleDateString('en-ZA', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC'
  })
}

const overlapsDate = (booking, date) => {
  if (!parseDate(booking.checkIn) || !parseDate(booking.checkOut)) {
    return false
  }

  // Checkout day is not occupied.
  return booking.checkIn <= date && date < booking.checkOut
}

function BookingRow({booking, setBalances, expanded, onToggle, children}) {
  const price = booking.agreedTotal ?? (booking.reconciledTotalCents != null ? booking.reconciledTotalCents / 100 : booking.quotedTotal)
  const status = booking.status

  return (
    <article className="booking-item">
      <button
        type="button"
        className={financeEnabled ? "booking-summary with-finance" : "booking-summary"}
        onClick={onToggle}
        aria-expanded={expanded}
      >
        <span className="booking-name">
          {ownerReview && 'TEST · '}{booking.guestName || 'Guest'}
        </span>

        <span>
          {formatDate(booking.checkIn)} - {formatDate(booking.checkOut)}
        </span>

        <span>
          {booking.guests ?? '-'} guests
        </span>

        <span className="booking-price">
          {Number.isFinite(price)
            ? zar(price * 100)
            : 'No price'}
        </span>

        <span className={`booking-status ${status}`}>
          {status.charAt(0).toUpperCase() + status.slice(1)}
        </span>

        {financeEnabled && <FinancialStatus setBalances={setBalances} booking={booking} />}
        <span
          aria-hidden="true"
          className={`booking-chevron ${expanded ? 'expanded' : ''}`}
        >
          &#9662;
        </span>
      </button>

      {expanded && (
        <div className="booking-details">
          {children}
        </div>
      )}
    </article>
  )
}

function PriceAdjustment({original, agreed, basis}) {
  if (
    !Number.isInteger(original) ||
    original <= 0 ||
    agreed === null ||
    agreed === undefined ||
    String(agreed).trim() === ''
  ) return null

  const finalPrice = Number(agreed)

  if (
    !Number.isInteger(finalPrice) ||
    finalPrice < 0 ||
    finalPrice > 15000000
  ) return null

  const difference = original - finalPrice
  const percentage = Math.abs(difference / original * 100)

  if (difference === 0) return null

  return (
    <div style={{
      background: difference > 0 ? '#edf8ef' : '#fff4e5',
      borderRadius: '8px',
      padding: '12px',
      marginTop: '12px',
      marginBottom: '12px',
      color: difference > 0 ? '#176534' : '#925400'
    }}>
      <strong>
        {difference > 0
          ? 'Negotiated discount: '
          : 'Additional charge: '}
        {zar(Math.abs(difference) * 100)}
        {' ('}
        {percentage.toLocaleString('en-ZA', {
          maximumFractionDigits: 2
        })}
        {'%)'}
      </strong>

      {basis && (
        <p style={{fontSize: '12px', marginBottom: 0}}>
          Compared with {basis}: {zar(original * 100)}
        </p>
      )}
    </div>
  )
}

function AdminDashboard() {
  const [defaultBps,setDefaultBps]=useState(null)
  const [businessError,setBusinessError]=useState(false)
  const [businessAttempt,retryBusiness]=useState(0)
  const [balances, setBalances] = useState({})
  const [vatDirty, setVatDirty] = useState(false)
  const [notice, setNotice] = useState('')
  const [expandedBooking, setExpandedBooking] = useState(null)
  const [bookingFilter, setBookingFilter] = useState('all')

  const toggleBooking = (id) => {
    setExpandedBooking(current => current === id ? null : id)
  }

  const [bookings, setBookings] = useState([])
  const [bookingRequests, setBookingRequests] = useState([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [requestsLoading, setRequestsLoading] = useState(true)
  const [requestsError, setRequestsError] = useState('')
  const [monthOffset, setMonthOffset] = useState(0)

  const getTodayKey = () => new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Johannesburg',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date())

  const [todayKey, setTodayKey] = useState(getTodayKey)

  useEffect(() => {
    const updateToday = () => setTodayKey(getTodayKey())

    const timer = window.setInterval(updateToday, 30000)
    window.addEventListener('focus', updateToday)
    document.addEventListener('visibilitychange', updateToday)

    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', updateToday)
      document.removeEventListener('visibilitychange', updateToday)
    }
  }, [])
  const [showCalendar, setShowCalendar] = useState(false)
  const [showPricing, setShowPricing] = useState(false)
  const [selectedDate, setSelectedDate] = useState(null)
  const [deletingId, setDeletingId] = useState(null)
  const [processingRequestId, setProcessingRequestId] = useState(null)
  const [requestActionError, setRequestActionError] = useState('')
  const [currentSettings, setCurrentSettings] = useState(null)
  const [currentSeasons, setCurrentSeasons] = useState(null)
  const [pricingErrors, setPricingErrors] = useState({})
  const [agreedPrices, setAgreedPrices] = useState({})
  const [showManualReservation, setShowManualReservation] = useState(false)

  useEffect(() => {
    const unsubscribe = onSnapshot(
      collection(db, 'bookings'),
      (snapshot) => {
        const records = snapshot.docs.map((document) => ({
          ...document.data(),
          id: document.id
        }))

        setBookings(records)
        setLoading(false)
        setError('')
      },
      () => {
        setError('Unable to load reservations from Firebase.')
        setLoading(false)
      }
    )

    return () => unsubscribe()
  }, [])

  // Customer requests are private and readable only by the administrator.
  useEffect(() => {
    const unsubscribe = onSnapshot(
      collection(db, 'bookingRequests'),
      (snapshot) => {
        const records = snapshot.docs.map((document) => ({
          ...document.data(),
          id:document.id
        }))

        setBookingRequests(records)
        setRequestsLoading(false)
        setRequestsError('')
      },
      (err) => {
        console.error('Unable to load booking requests:', err)
        setRequestsError('Unable to load booking requests from Firebase.')
        setRequestsLoading(false)
      }
    )

    return () => unsubscribe()
  }, [])

  const currentMonth = useMemo(() => {
    const [currentYear, currentMonthNumber] =
      todayKey.split('-').map(Number)

    return new Date(
      currentYear,
      currentMonthNumber - 1 + monthOffset,
      1
    )
  }, [monthOffset, todayKey])

  const year = currentMonth.getFullYear()
  const month = currentMonth.getMonth()

  const monthLabel = currentMonth.toLocaleDateString('en-ZA', {
    month: 'long',
    year: 'numeric'
  })

  const daysInMonth = new Date(year, month + 1, 0).getDate()
  const blankDays = (currentMonth.getDay() + 6) % 7

  const activeBookings = useMemo(() => {
    return bookings.filter((booking) => booking.status === 'confirmed')
  }, [bookings])

  const pendingBookings = useMemo(() => {
    return bookingRequests
      .filter((booking) => booking.status === 'pending')
      .sort((a, b) => {
        const first = a.createdAt?.toMillis?.() || 0
        const second = b.createdAt?.toMillis?.() || 0

        return second - first
      })
  }, [bookingRequests])

  // Subscribe once to pricing, not once per booking.
  useEffect(() => {
    const setPricingError = (key, message) => {
      setPricingErrors(current => ({...current, [key]: message}))
    }
    const stopSettings = onSnapshot(
      doc(db, 'pricingSettings', 'default'),
      {includeMetadataChanges: true},
      snapshot => {
        setCurrentSettings(snapshot.metadata.fromCache ? null :
          snapshot.exists() ? snapshot.data() : null)
        setPricingError('settings', !snapshot.metadata.fromCache && !snapshot.exists()
          ? 'Save the nightly rate under Advanced Options → Price Management → Standard Pricing before booking.' : '')
      },
      () => {
        setCurrentSettings(null)
        setPricingError('settings', 'Current standard pricing unavailable.')
      }
    )
    const stopSeasons = onSnapshot(
      collection(db, 'seasonalPricing'),
      {includeMetadataChanges: true},
      snapshot => {
        setCurrentSeasons(snapshot.metadata.fromCache ? null :
          snapshot.docs.map(item => ({...item.data(), id: item.id})))
        setPricingError('seasons', '')
      },
      () => {
        setCurrentSeasons(null)
        setPricingError('seasons', 'Current seasonal pricing unavailable.')
      }
    )
    return () => { stopSettings(); stopSeasons() }
  }, [])

  const verifiedPrices = useMemo(() => {
    if (!currentSettings || !currentSeasons) return {}
    return Object.fromEntries(pendingBookings.map(booking => {
      try {
        const price = quotation(booking.checkIn, booking.checkOut,
          booking.guests, currentSettings, currentSeasons)
        const gross = price.snapshot.grossCents / 100
        const originalQuote = Number.isFinite(booking.quotedTotal) &&
          booking.quotedTotal > 0 && booking.currency === 'ZAR'
          ? booking.quotedTotal : null
        return [booking.id, {...price, currentTotal: gross, originalQuote,
          priceChanged: originalQuote !== gross,
          difference: originalQuote === null ? null : gross - originalQuote}]
      } catch (err) {
        return [booking.id, {error: err.message}]
      }
    }))
  }, [pendingBookings, currentSettings, currentSeasons])

  const getBookingsForDate = (date) => {
    return [...activeBookings, ...pendingBookings].filter((booking) => {
      return overlapsDate(booking, date)
    })
  }

  const selectedBookings = selectedDate
    ? getBookingsForDate(selectedDate)
    : []

const handleDeleteReservation = async (booking) => {
  const confirmed = window.confirm(
    `Cancel the reservation for ${booking.guestName || 'Guest'}?\n\n` +
    `Arrival: ${formatDate(booking.checkIn)}\n` +
    `Departure: ${formatDate(booking.checkOut)}\n\n` +
    'This will permanently remove the reservation and release its reserved dates. This action cannot be undone.'
  )

  if (!confirmed) return

  setDeletingId(booking.id)
  setError('')

  try {
    await deleteConfirmedReservation(booking.id)
  } catch (err) {
    console.error('Failed to delete reservation:', err)
    setError('Unable to cancel reservation. Check Firebase permissions.')
  } finally {
    setDeletingId(null)
  }
}

  const handleRequestAction = async (booking, action) => {
    if (processingRequestId || booking.status !== 'pending') return

    const isAccept = action === 'accept'

    setProcessingRequestId(booking.id)
    setRequestActionError('')

    try {
      if (isAccept) {
        const rawPrice =
          agreedPrices[booking.id] ??
          booking.quotedTotal ??
          ''

        const agreedTotal =
          String(rawPrice).trim() === ''
            ? null
            : Number(rawPrice)

        if (
          !Number.isInteger(agreedTotal) ||
          agreedTotal < 0 ||
          agreedTotal > 15000000
        ) {
          setRequestActionError(
            'Please enter a valid final agreed price. R0 is permitted.'
          )
          return
        }

        let verification

        try {
          verification = await verifyBookingPrice(booking, db)
        } catch (err) {
          console.error('Pricing verification failed:', err)
          setRequestActionError(
            'Current pricing could not be verified. Approval has been stopped. Please try again.'
          )
          return
        }

        const originalPrice =
          verification.originalQuote === null
            ? 'Unavailable'
            : zar(verification.originalQuote * 100)

        const currentPrice =
          zar(verification.currentTotal * 100)

        const finalPrice =
          zar(agreedTotal * 100)

        const warning = verification.priceChanged
          ? '\nWARNING: The original booking price differs from current pricing or is unavailable. This may be due to a rate change or invalid booking price data. Review carefully before confirming.\n'
          : ''

        const prompt =
          `Accept booking for ${booking.guestName || 'Guest'}?\n\n` +
          `Arrival: ${formatDate(booking.checkIn)}\n` +
          `Departure: ${formatDate(booking.checkOut)}\n\n` +
          `Original booking price: ${originalPrice}\n` +
          `Current calculated price: ${currentPrice}\n` +
          `Final agreed price: ${finalPrice}\n` +
          warning +
          (agreedTotal === 0
            ? '\nComplimentary accommodation: R0.\n'
            : '') +
          '\nConfirm this reservation at the final agreed price and block its dates?'

        if (!window.confirm(prompt)) return

        await acceptBookingRequest(
          booking.id,
          db,
          agreedTotal
        )
      } else {
        const prompt =
          `Decline the booking request for ${booking.guestName || 'Guest'}?\n\n` +
          'This request and its customer details will be permanently deleted. The requested dates will remain available.'

        if (!window.confirm(prompt)) return

        requireLocalWrites()
        await deleteDoc(doc(db, 'bookingRequests', booking.id))
      }
    } catch (err) {
      console.error(`Unable to ${action} booking request:`, err)

      setRequestActionError(
        isAccept
          ? 'Unable to confirm approval. Refresh and check availability and request status before trying again.'
          : 'Unable to decline this request. Please check Firebase permissions and try again.'
      )
    } finally {
      setProcessingRequestId(null)
    }
  }

  const handleSignOut = async () => {
    try {
      await signOut(auth)
    } catch {
      setError('Unable to sign out. Please try again.')
    }
  }

  function handlePaymentNotice(message, bookingId) {
    setNotice(message)
    if (bookingId) {
      setBookingFilter('confirmed')
      setExpandedBooking('confirmed-' + bookingId)
    }
  }

  const outstanding = [...pendingBookings, ...activeBookings].map(booking => {
    const source = booking.status === 'pending' ? 'bookingRequests' : 'bookings'
    const balance = balances[source + booking.id]
    return balance && balance.revision === booking.financeRevision ? balance.due : undefined
  })

  return (
    <main style={styles.page}>
      <header style={styles.header}>
        <div>
          <h1 style={{marginBottom: '5px'}}>
            The Way Home
          </h1>

          <h2 style={{marginTop: 0}}>
            Booking Administration
          </h2>
        </div>

        <button
          type="button"
          onClick={handleSignOut}
          style={styles.button}
        >
          Sign Out
        </button>
      </header>
      {financeEnabled && <p role="status" className="admin-notice">
        {productionFinance ? (notice || 'Email delivery disabled') : <>
          {ownerReview ? 'Owner review · TEST bookings and invoices only · No emails sent' : 'Local payment sandbox'} · {notice || (ownerReview ? 'Use sample data' : 'Emulator data only')}
        </>}
      </p>}
      <div className="booking-toolbar">
        {[
          ['all', 'All', pendingBookings.length + activeBookings.length],
          ['pending', 'Pending', pendingBookings.length],
          ['confirmed', 'Confirmed', activeBookings.length]
        ].map(([value, label, count]) => (
          <button
            key={value}
            type="button"
            className={`booking-filter ${bookingFilter === value ? 'active' : ''}`}
            aria-pressed={bookingFilter === value}
            onClick={() => {
              setBookingFilter(value)
              setExpandedBooking(null)
            }}
          >
            {label} ({count})
          </button>
        ))}
        {financeEnabled && <strong className="due-count">
          Awaiting payment ({outstanding.includes(undefined) ? '…' : outstanding.filter(Boolean).length})
          {outstanding.includes(null) && ' · Some histories unknown'}
        </strong>}
      </div>
      {financeEnabled && (pricingErrors.settings || pricingErrors.seasons) && <p role="alert">
        {pricingErrors.settings || pricingErrors.seasons}
      </p>}
      {financeEnabled && !defaultBps && (businessError ? <p role="alert">
        Unable to load deposit defaults. Check your connection or sign in again.{' '}
        <button type="button" onClick={()=>{setBusinessError(false); retryBusiness(n=>n+1)}}>Retry business settings</button>
      </p> : <p role="status">Loading booking preferences…</p>)}
      {financeEnabled && vatDirty && <p role="alert">
        Unsaved VAT changes. Save or discard them under Advanced Options → Price Management → VAT Settings before creating a manual request.
      </p>}
      <button
        type="button"
        disabled={(vatDirty || (financeEnabled && !defaultBps)) && !showManualReservation}
        style={styles.button}
        onClick={() => setShowManualReservation((current) => !current)}
      >
        {showManualReservation
          ? 'Close Manual Reservation'
          : '+ Add Manual Reservation'}
      </button>


      {showManualReservation && (
    <div style={{marginTop: '20px'}}>
      <ManualReservation defaultBps={defaultBps}
        vatDirty={vatDirty} pricingVersion={currentSettings?.version}
        bookings={bookings}
        onSaved={() => {
          setShowManualReservation(false)
          if (financeEnabled) {
            setBookingFilter('pending')
            setNotice('Manual request saved. Open it under Pending to record payment and confirm.')
          }
        }}
        onCancel={() => setShowManualReservation(false)}
      />
    </div>
  )}

      {error && (
        <p role="alert" style={{color: '#b00020'}}>
          {error}
        </p>
      )}

      <section style={{...styles.card, marginTop: 16, padding: '0 16px'}}>
        <button
          type="button"
          aria-expanded={showCalendar}
          aria-controls="admin-availability-calendar"
          onClick={() => setShowCalendar(current => !current)}
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            width: '100%',
            padding: '12px 4px',
            border: 'none',
            background: 'transparent',
            color: '#082f6d',
            fontSize: '18px',
            fontWeight: 'bold',
            cursor: 'pointer',
            textAlign: 'left'
          }}
        >
          <span>Availability Calendar</span>
          <span aria-hidden="true">
            {showCalendar ? '\u25B2' : '\u25BC'}
          </span>
        </button>

        <div
          id="admin-availability-calendar"
          hidden={!showCalendar}
          style={{paddingTop: '12px'}}
        >
        <p>Amber requests leave dates available. Red reservations block occupied nights.</p>
        <div style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '10px'
        }}>
          <button
            type="button"
            aria-label="Previous month"
            onClick={() => {
              setMonthOffset((current) => current - 1)
              setSelectedDate(null)
            }}
            style={styles.button}
          >
            &#8249;
          </button>

          <h3>{monthLabel}</h3>

          <button
            type="button"
            aria-label="Next month"
            onClick={() => {
              setMonthOffset((current) => current + 1)
              setSelectedDate(null)
            }}
            style={styles.button}
          >
            &#8250;
          </button>
        </div>

        <div style={styles.calendar}>
          {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day) => (
            <div
              key={day}
              style={{
                textAlign: 'center',
                padding: '12px 0',
                fontWeight: 'bold'
              }}
            >
              {day}
            </div>
          ))}

          {Array.from({length: blankDays}, (_, index) => (
            <div key={`blank-${index}`} />
          ))}

          {Array.from({length: daysInMonth}, (_, index) => {
            const day = index + 1
            const date = dateKey(year, month, day)
            const reservations = getBookingsForDate(date)

            const confirmed = reservations.some((booking) => {
              return booking.status === 'confirmed'
            })

            const pending = reservations.some(booking => booking.status === 'pending')
            const unknown = loading || requestsLoading || Boolean(error || requestsError)
            const isPast = date < todayKey
            const isToday = date === todayKey

            const background = isPast
              ? '#eeeeee'
              : confirmed
                ? '#fecaca'
                : pending
                  ? '#fde68a'
                  : unknown
                    ? '#e2e8f0'
                    : '#dcfce7'
            const dayStatus = confirmed && pending ? 'confirmed reservation and pending request' : confirmed ? 'confirmed reservation' : pending ? 'pending request' : unknown ? 'availability unknown' : 'no reservation'

            return (
              <button
                key={date}
                type="button"
                onClick={() => setSelectedDate(date)}
                aria-pressed={selectedDate === date}
                aria-current={isToday ? 'date' : undefined}
                aria-label={`${formatDate(date)}, ${
                  dayStatus
                }`}
                style={{
                  ...styles.day,
                  background,
                  color: isPast ? '#595959' : '#082f6d',
                  border: selectedDate === date
                    ? '2px solid #082f6d'
                    : isToday
                      ? '2px solid #2563eb'
                      : styles.day.border,
                  fontWeight: confirmed || pending
                    ? 'bold'
                    : 'normal'
                }}
              >
                {day}
                {confirmed && pending && <span style={{display:'block', fontSize:'11px'}}>+ Pending</span>}
              </button>
            )
          })}
        </div>

        <div style={{
          display: 'flex',
          gap: '20px',
          flexWrap: 'wrap',
          marginTop: '20px',
          fontSize: '14px'
        }}>
          {[
            ['#eeeeee', 'Past dates'],
            ['#dcfce7', 'Available'],
            ['#fecaca', 'Confirmed'],
            ['#fde68a', 'Pending'],
            ['#e2e8f0', 'Unknown'],
            ['#2563eb', 'Today (outline)']
          ].map(([color, label]) => (
            <span key={label} style={{display:'inline-flex', alignItems:'center', gap:'6px'}}>
              <span aria-hidden="true" style={{width:'14px', height:'14px', background:color, border:'1px solid #b7c8d5', borderRadius:'3px'}} />
              {label}
            </span>
          ))}
        </div>

        {selectedDate && (
          <div style={{
            marginTop: '20px',
            padding: '15px',
            background: '#eef7fd',
            borderRadius: '8px'
          }}>
            <h3>{formatDate(selectedDate)}</h3>

            {selectedBookings.length === 0 ? (
              <p>{loading || requestsLoading || error || requestsError ? 'Calendar data is not fully available.' : 'No reservations or pending requests for this date.'}</p>
            ) : (
              selectedBookings.map((booking) => (
                <div key={`${booking.status}-${booking.id}`}>
                  <strong>
                    {booking.guestName || 'Guest'}
                  </strong>

                  <p>
                    {formatDate(booking.checkIn)}
                    {' – '}
                    {formatDate(booking.checkOut)}
                  </p>

                  <p>
                    Status: {booking.status === 'confirmed' ? 'Confirmed' : 'Pending approval'}
                  </p>
                </div>
              ))
            )}
          </div>
        )}
      </div>
      </section>



<section style={{
  ...styles.card,
  display: bookingFilter === 'confirmed' ? 'none' : undefined
}}>
  <h2>New Booking Requests
          {' '}
          ({pendingBookings.length})
        </h2>

        {requestActionError && (
          <p role="alert" style={{color:'#b00020'}}>
            {requestActionError}
          </p>
        )}

        {requestsLoading && <p>Loading booking requests...</p>}

        {requestsError && (
          <p role="alert" style={{color:'#b00020'}}>{requestsError}</p>
        )}

        {!requestsLoading && !requestsError && pendingBookings.length === 0 && (
          <p>No new booking requests at the moment.</p>
        )}

        {pendingBookings.map((booking) => {
          return (
            <BookingRow setBalances={setBalances}
  key={`pending-${booking.id}`}
  booking={booking}
  expanded={expandedBooking === `pending-${booking.id}`}
  onToggle={() => toggleBooking(`pending-${booking.id}`)}
>
              <h3 style={{marginTop: 0}}>
                {booking.guestName || 'Guest'}
              </h3>

              <p>
                <strong>Arrival:</strong>{' '}
                {formatDate(booking.checkIn)}
              </p>

              <p>
                <strong>Departure:</strong>{' '}
                {formatDate(booking.checkOut)}
              </p>

              <p>
                <strong>Guests:</strong>{' '}
                {booking.guests ?? 'Not specified'}
              </p>

              <p>
                <strong>Email:</strong>{' '}
                {booking.email || 'Not provided'}
              </p>

              <p>
                <strong>Telephone:</strong>{' '}
                {booking.phone || 'Not provided'}
              </p>

              <p>
                <strong>Status:</strong> Pending approval
              </p>

              {booking.notes && (
                <p>
                  <strong>Special requests:</strong>{' '}
                  {booking.notes}
                </p>
              )}

<details className="price-review" open={!financeEnabled || !verifiedPrices[booking.id] ||
    !!verifiedPrices[booking.id].error || verifiedPrices[booking.id].priceChanged || undefined}>
  <summary>Booking price details</summary>

<div style={{
  background: '#eef7fd',
  border: '1px solid #b7ddf6',
  borderRadius: '8px',
  padding: '15px',
  marginTop: '15px'
}}>


  {Number.isFinite(booking.quotedTotal) &&
   booking.quotedTotal > 0 ? (
    <>
      <p>
        <strong>Number of nights:</strong>{' '}
        {booking.nights}
      </p>

      

      {Array.isArray(booking.priceBreakdown) && (
        <div>
          {booking.priceBreakdown.map((night, index) => (
            <div
              key={index}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                gap: '10px',
                padding: '8px 0',
                borderBottom: '1px solid #d5e5ef',
                fontSize: '13px'
              }}
            >
              <span>
                {formatDate(night?.date)} —{' '}
                {typeof night?.season === 'string'
                  ? night.season
                  : 'Unknown rate'}
              </span>

              <strong>
                {Number.isFinite(night?.total)
                  ? zar(night.grossCents ?? night.total * 100)
                  : 'Invalid amount'}
              </strong>
            </div>
          ))}
        </div>
      )}

      <h3 style={{color: '#176534'}}>
        Quoted total: {zar(booking.quotedTotal * 100)}
      </h3>

      <p style={{fontSize: '12px', color: '#785400'}}>
        {booking.source === 'manual' ? 'Original manual quote.' : 'Original customer quote at the time of submission.'}
      </p>
    </>
  ) : (
    <p style={{color: '#785400'}}>
      No valid quoted price is stored for this request.
      The owner may enter an agreed price.
    </p>
  )}
</div>

{/* INDEPENDENT PRICE VERIFICATION */}

{verifiedPrices[booking.id] && !verifiedPrices[booking.id].error ? (
  <div style={{
    background: '#f4f8f5',
    border: '1px solid #b7d8c0',
    borderRadius: '8px',
    padding: '15px',
    marginTop: '15px'
  }}>
    <h4 style={{marginTop: 0}}>
      Current Pricing
    </h4>

    <p>
      <strong>Current total:</strong>{' '}
      {zar(verifiedPrices[booking.id].currentTotal * 100)}
    </p>

    

    {verifiedPrices[booking.id].originalQuote === null ? (
      <p style={{color: '#785400'}}>
        No original quote is available.
        Review the calculated price before approval.
      </p>
    ) : verifiedPrices[booking.id].priceChanged ? (
      <div style={{color: '#b00020'}}>
        <strong>Warning: Booking price discrepancy.</strong>

        <p>
          Price difference: {zar(verifiedPrices[booking.id].difference * 100)}
        </p>

        <p>
          Review the new price with the customer
          before accepting this reservation.
        </p>
      </div>
    ) : (
      <p style={{color: '#176534'}}>
        Current total matches the customer quote.
      </p>
    )}

    
  </div>
) : (
  <p style={{color: '#785400'}}>
    {verifiedPrices[booking.id]?.error || pricingErrors.settings ||
      pricingErrors.seasons || 'Waiting for current pricing from Firebase...'}
    {' '}Approval requires successful pricing verification.
  </p>
)}
</details>
{financeEnabled ? (
  <PaymentPanel booking={booking} notify={handlePaymentNotice}
    priceVerified={Number.isFinite(verifiedPrices[booking.id]?.currentTotal)} />
) : <>

<div style={{
  background: '#ffffff',
  border: '1px solid #b7ddf6',
  borderRadius: '8px',
  padding: '15px',
  marginTop: '15px'
}}>
  <label
    htmlFor={`agreed-price-${booking.id}`}
    style={{
      display: 'block',
      fontWeight: 'bold',
      marginBottom: '10px'
    }}
  >
    Final Agreed Price (ZAR)
  </label>

  <input
    id={`agreed-price-${booking.id}`}
    type="number"
    min="0"
    max="15000000"
    step="1"
    value={
      agreedPrices[booking.id] ??
      booking.quotedTotal ??
      ''
    }
    onChange={(event) => {
      setAgreedPrices((current) => ({
        ...current,
        [booking.id]: event.target.value
      }))
    }}
    disabled={processingRequestId !== null}
    placeholder="Enter agreed price"
    style={{
      width: '100%',
      maxWidth: '250px',
      padding: '10px',
      border: '1px solid #b7ddf6',
      borderRadius: '6px',
      fontSize: '18px',
      boxSizing: 'border-box'
    }}
  />

  <PriceAdjustment
    original={
      Number.isFinite(booking.quotedTotal) &&
      booking.quotedTotal > 0 &&
      booking.currency === 'ZAR'
        ? booking.quotedTotal
        : verifiedPrices[booking.id]?.currentTotal
    }
    agreed={
      agreedPrices[booking.id] ??
      booking.quotedTotal ??
      ''
    }
    basis={
      Number.isFinite(booking.quotedTotal) &&
      booking.quotedTotal > 0 &&
      booking.currency === 'ZAR'
        ? 'original customer quote'
        : 'current calculated price'
    }
  />

  <p style={{
    fontSize: '12px',
    color: '#617386',
    marginBottom: 0
  }}>
    The owner may adjust the final price independently
    of seasonal rates, including complimentary accommodation.
  </p>
</div>

              <p style={{fontSize: '13px',color: '#785400'}}>
                Awaiting owner approval.
              </p>

              <div style={{display:'flex',gap:'10px',flexWrap:'wrap',marginTop:'14px'}}>
                <button
                  type="button"
                  onClick={() => handleRequestAction(booking, 'accept')}
                  disabled={processingRequestId !== null}
                  style={{
                    ...styles.button,
                    background:'#176534',
                    opacity:processingRequestId !== null ? 0.6 : 1,
                    cursor:processingRequestId !== null ? 'wait' : 'pointer'
                  }}
                >
                  {processingRequestId === booking.id ? 'Processing...' : 'Accept'}
                </button>
                <button
                  type="button"
                  onClick={() => handleRequestAction(booking, 'decline')}
                  disabled={processingRequestId !== null}
                  style={{
                    ...styles.button,
                    background:'#b00020',
                    opacity:processingRequestId !== null ? 0.6 : 1,
                    cursor:processingRequestId !== null ? 'wait' : 'pointer'
                  }}
                >
                  Decline
                </button>
              </div>
              </>}
            </BookingRow>
          )
        })}
      </section>

      <section style={{
  ...styles.card,
  display: bookingFilter === 'pending' ? 'none' : undefined
}}>
  <h2>Confirmed Reservations ({activeBookings.length})</h2>

        {loading && <p>Loading reservations...</p>}

        {!loading && !error && !activeBookings.some(
          (booking) => booking.status === 'confirmed'
        ) && (
          <p>No confirmed reservations yet.</p>
        )}

        {activeBookings
          .filter((booking) => booking.status === 'confirmed')
          .sort((a, b) => (
            (a.checkIn || '').localeCompare(b.checkIn || '')
          ))
          .map((booking) => (
            <BookingRow setBalances={setBalances}
  key={`confirmed-${booking.id}`}
  booking={booking}
  expanded={expandedBooking === `confirmed-${booking.id}`}
  onToggle={() => toggleBooking(`confirmed-${booking.id}`)}
>
              <strong>
                {booking.guestName || 'Guest'}
              </strong>

              <p>
                {formatDate(booking.checkIn)}
                {' – '}
                {formatDate(booking.checkOut)}
              </p>

              <p>
                Guests: {booking.guests ?? 'Not specified'}
              </p>
<div className="booking-details-grid">
  <p>
    <strong>Email:</strong>{' '}
    {booking.email || 'Not provided'}
  </p>

  <p>
    <strong>Telephone:</strong>{' '}
    {booking.phone || 'Not provided'}
  </p>

  <p>
    <strong>Source:</strong>{' '}
    {booking.source === 'manual'
      ? 'Manual reservation'
      : booking.source === 'request'
        ? 'Website request'
        : 'Not specified'}
  </p>

  <p>
    <strong>Special requests:</strong>{' '}
    {booking.notes || 'None'}
  </p>
</div>

<details className="price-review" open={!financeEnabled || undefined}>
  <summary>Booking price details</summary>

<div style={{
  background: '#eef7fd',
  borderRadius: '8px',
  padding: '12px',
  marginTop: '10px',
  marginBottom: '10px'
}}>
  {Number.isFinite(booking.originalQuotedTotal) && (
    <p>
      <strong>Original quoted price:</strong>{' '}
      {zar(booking.originalQuotedTotal * 100)}
    </p>
  )}

  <PriceAdjustment
    original={booking.originalQuotedTotal}
    agreed={booking.agreedTotal}
  />

  {Number.isFinite(booking.agreedTotal) ? (
    <h3 style={{
      color: '#176534',
      margin: '8px 0'
    }}>
      Agreed price: {zar(booking.agreedTotal * 100)}
    </h3>
  ) : (
    <p style={{color: '#617386'}}>
      {booking.reconciledTotalCents == null ? 'No agreed price recorded.' : 'Reconciled price ' + zar(booking.reconciledTotalCents)}
    </p>
  )}
</div>
</details>
                {financeEnabled ? <PaymentPanel booking={booking} notify={handlePaymentNotice} /> :
                <button
                type="button"
                onClick={() => handleDeleteReservation(booking)}
                disabled={deletingId === booking.id}
                style={{
                    background: '#b00020',
                    color: '#fff',
                    border: 'none',
                    borderRadius: '7px',
                    padding: '9px 14px',
                    cursor: deletingId === booking.id ? 'wait' : 'pointer',
                    marginTop: '8px'
                }}
                >
                {deletingId === booking.id
                    ? 'Cancelling...'
                    : 'Cancel Booking'}
                </button>}

            </BookingRow>
          ))}
      </section>
      {financeEnabled && (
        <details className="admin-archive" style={styles.card}>
          <summary>Cancelled Reservations</summary>
          {!loading && !error && !bookings.some(b => b.status === 'cancelled') && <p>No cancelled reservations.</p>}
          {bookings.filter(b => b.status === 'cancelled').map(booking =>
            <BookingRow key={booking.id} booking={booking}
              expanded={expandedBooking === 'cancelled-' + booking.id}
              onToggle={() => toggleBooking('cancelled-' + booking.id)}>
              <PaymentPanel booking={booking} notify={handlePaymentNotice} />
            </BookingRow>
          )}
        </details>
      )}

      {financeEnabled && <Invoices style={styles.card} bookings={bookings} />}
      <details className="admin-advanced" style={styles.card}>
        <summary>Advanced Options</summary>
        <section>
          <button type="button" className="price-trigger"
            aria-expanded={showPricing} aria-controls="admin-pricing-management"
            onClick={() => setShowPricing(current => !current)}>
            Price Management
          </button>

          <div
            id="admin-pricing-management"
            hidden={!showPricing}
          >
            <PricingManagement vatDirty={vatDirty} setVatDirty={setVatDirty} />
          </div>
        </section>
        {financeEnabled && <BusinessSettings key={businessAttempt} onLoad={setDefaultBps} onError={setBusinessError} />}
      </details>
      <footer className="admin-figtree">
        <img src={import.meta.env.BASE_URL + 'images/figtree/figtreelogo-128w.webp'} width="48" height="48" alt="" />
        <strong>Figtree Craft Stall</strong>
        <a href="https://figtree-88f0e.web.app/" target="_blank" rel="noopener noreferrer">View Website</a>
        <a href="https://figtree-88f0e.web.app/admin" target="_blank" rel="noopener noreferrer">Admin Login</a>
      </footer>
    </main>
  )
}

export default AdminDashboard




