import {productionFinance} from '../firebase.js'
import EmailControls from './EmailControls.jsx'
import {useEffect,useState} from 'react'
import {finance} from '../utils/adminFinance.js'
import {zar} from '../utils/zar.js'
import {AdminAccordion,Option} from './AdminAccordion.jsx'

const titles = {deposit:'Deposit confirmation',paid:'Final paid invoice',statement:'Updated payment statement',
  correction:'Payment correction statement',adjustment:'Booking adjustment statement'}

function usePdf() {
  const [url,setUrl]=useState('')
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  useEffect(()=>()=>{if(url)URL.revokeObjectURL(url)},[url])
  async function run(action,doc,reference,refresh) {
    setBusy(true)
    setError('')
    try {
      if(action==='retry') {
        await finance({type:'retryPdf',id:doc.id})
        refresh()
        return
      }
      const {pdf}=await finance({type:'getPdf',id:doc.id})
      const bytes=Uint8Array.from(atob(pdf),ch=>ch.charCodeAt(0))
      const link=URL.createObjectURL(new Blob([bytes],{type:'application/pdf'}))
      if(action==='view') setUrl(link)
      else {
        const a=document.createElement('a')
        a.href=link
        a.download=(doc.refundReference ?? reference+'-v'+doc.version)+'.pdf'
        a.click()
        setTimeout(()=>URL.revokeObjectURL(link),30000)
      }
    } catch(e) {setError(e.message)}
    finally {setBusy(false)}
  }
  return {url,busy,error,run,close:()=>setUrl('')}
}

function PdfPreview({url,title}) {
  return <><a href={url} target="_blank" rel="noopener noreferrer">Open in new tab</a>
    <iframe title={title} src={url}/></>
}

function PdfActions({document:doc,reference,refresh,latest}) {
  const {url,busy,error,run,close}=usePdf()
  return <section className="invoice-version">
    <strong>{latest?'Latest document':'Previous document'} &middot; {doc.title ?? titles[doc.stage]} &middot; v{doc.version}</strong>
    {doc.refundReference && <div>{doc.refundReference}</div>}
    <p>{doc.date} · {doc.status}</p>
    {doc.status==='Ready'?<>
      <button disabled={busy} onClick={()=>url?close():run('view',doc,reference)}>{url?'Close PDF':'View PDF'}</button>
      <button disabled={busy} onClick={()=>run('download',doc,reference)}>Download PDF</button>
      {url && <PdfPreview title={reference+' version '+doc.version} url={url}/>}
    </>:<button disabled={busy} onClick={()=>run('retry',doc,reference,refresh)}>Retry generation</button>}
    <EmailControls key={doc.email?.revision} doc={doc} refresh={refresh}/>
    {error && <p role="alert">{error}</p>}
  </section>
}

function Versions({row,refresh}) {
  return [...row.documents].reverse().map(doc=><PdfActions key={doc.id+'-'+row.latestId}
    latest={doc.id===row.latestId} document={doc} reference={row.reference} refresh={refresh}/>)
}

// The catalogue is only read on request. Rendering never issues a document or sends mail.
export function BookingInvoice({booking,account}) {
  const [row,setRow]=useState()
  const [panel,setPanel]=useState('')
  const [loading,setLoading]=useState(false)
  const [message,setMessage]=useState('')
  const pdf=usePdf()
  const pending=booking.status==='pending' || (booking.status==='declined' && !account.totalRefundedCents)
  const latest=row?.documents.find(doc=>doc.id===row.latestId)
  const ready=latest?.status==='Ready'
  const busy=loading || pdf.busy
  const unavailable=pending || busy || (row!==undefined && !ready)
  const emailUnavailable=productionFinance || (row!==undefined && !latest?.email)
  const refresh=()=>open('history',true)

  async function open(action,force=false) {
    if(busy)return
    if(!force && panel===action && action!=='download') {
      setPanel('')
      pdf.close()
      return
    }
    setMessage('')
    setLoading(true)
    pdf.close()
    setPanel('')
    try {
      const current=row!==undefined && !force ? row :
        (await finance({type:'invoices'})).find(entry=>entry.bookingId===booking.id) ?? null
      if(current && (current.total!==account.agreedTotalCents || current.received!==account.totalPaidCents)) {
        setMessage('The balance has changed. Reopen this booking to check the latest totals.')
        return
      }
      setRow(current)
      const doc=current?.documents.find(item=>item.id===current.latestId)
      if(action==='history') setPanel('history')
      else if(doc?.status==='Ready') {
        if(action==='email') setPanel('email')
        else {
          await pdf.run(action,doc,current.reference)
          if(action==='view')setPanel('view')
        }
      }
    } catch(error) {setMessage(error.message)}
    finally {setLoading(false)}
  }

  return <details className="booking-invoice">
    <summary>Invoices</summary>
    {row && <small>{row.reference}</small>}
    <div className="invoice-actions">
      <button type="button" disabled={unavailable} onClick={()=>open('view')}>
        {pdf.url?'Close PDF':'View Invoice'}</button>
      <button type="button" disabled={unavailable} onClick={()=>open('download')}>Download PDF</button>
      <button type="button" disabled={unavailable || emailUnavailable} aria-expanded={panel==='email'}
        onClick={()=>open('email')}>Email Invoice</button>
      <button type="button" disabled={pending || busy} aria-expanded={panel==='history'}
        onClick={()=>open('history')}>Invoice History</button>
    </div>
    {pending ? <small>{booking.status==='declined' ? 'No invoice was issued for this declined request.' : 'Invoices are available after confirmation.'}</small> : <>
      {busy && <small role="status">Loading invoice…</small>}
      {row!==undefined && !ready && <small role="status">
        {!row?.documents.length?'No invoice issued for this stay.' : latest ?
          'Latest PDF is '+latest.status.toLowerCase()+'. Check Invoice History.' :
          'No current invoice. Previous versions are in Invoice History.'}
        <button type="button" className="secondary" disabled={busy} onClick={refresh}>Refresh</button>
      </small>}
      <small>{productionFinance ? 'Manual email delivery is unavailable. Check delivery in Invoice History.'
        : ready && !latest.email ? 'Email is unavailable for this document.' : 'Test capture only. No emails sent.'}</small>
    </>}
    {(message || pdf.error) && <p role="alert">{message || pdf.error}</p>}
    {pdf.url && <PdfPreview url={pdf.url} title={row.reference+' version '+latest.version}/>}
    {panel==='email' && latest?.email && <EmailControls doc={latest} refresh={refresh}/>}
    {panel==='history' && row && <Versions row={row} refresh={refresh}/>}
  </details>
}

export default function Invoices({style,bookings}) {
  const [open,setOpen]=useState(false)
  const [rows,setRows]=useState([])
  const [message,setMessage]=useState('')
  const [query,setQuery]=useState('')
  const [version,setVersion]=useState(0)
  function refresh(){setVersion(v=>v+1)}
  useEffect(()=>{
    if(!open)return
    let active=true, timer
    // The booking snapshot can arrive before the immutable PDF and its delivery attempt.
    async function read(attempt=0) {
      try {
        const data=await finance({type:'invoices'})
        if(!active)return
        setRows(data.sort((a,b)=>b.reference.localeCompare(a.reference)))
        setMessage(data.length?'':'No invoices yet.')
        const pending=data.some(row=>row.documents.some(doc=>doc.id===row.latestId &&
          (doc.status==='Pending' || (doc.status==='Ready' && ['awaiting','queued','processing'].includes(doc.email?.state)))))
        if(pending && attempt<18) timer=setTimeout(()=>read(attempt+1),Math.min(500*2**attempt,4000))
      } catch(e) { if(active)setMessage(e.message) }
    }
    read()
    return ()=>{active=false; clearTimeout(timer)}
  },[open,version,bookings])
  const matches=rows.filter(row=>[row.reference,row.customer.name,...row.documents.map(doc=>doc.refundReference)]
    .join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  return <details className="admin-advanced invoices" style={style} onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>Invoices</summary>
    <small>{productionFinance ? 'See each document for email status.' : 'Test capture only. No external email delivery.'}</small>
    <label>Search invoices<input type="search" placeholder="Reference or customer name" value={query} onChange={e=>setQuery(e.target.value)}/></label>
    <button className="invoice-action" onClick={refresh}>Refresh invoices</button>
    <p role="status">{message || (rows.length && !matches.length?'No matching invoices.':'')}</p>
    <AdminAccordion>{matches.map(row=><Option key={row.reference} title={(import.meta.env.MODE === 'owner-review' ? 'TEST · ' : '')+row.reference+' · '+row.customer.name}
      summary={<>
        Current total {zar(row.total)} · Net received {zar(row.received)} · Outstanding {zar(row.balance)}
        <br/>{row.status} {row.balance>0 && ' · Due '+row.deadline} {row.overdue && <strong className="overdue">Overdue</strong>}
      </>}>
      {row.refunded>0 && <p>Refunded {zar(row.refunded)} · Net retained {zar(row.received)}</p>}
      {!row.documents.length && <p>No payment document prepared.</p>}
      {!!row.documents.length && !row.latestId && <p>Earlier documents do not reflect the current balance. Use the summary above.</p>}
      <Versions row={row} refresh={refresh}/>
    </Option>)}</AdminAccordion>
  </details>
}
