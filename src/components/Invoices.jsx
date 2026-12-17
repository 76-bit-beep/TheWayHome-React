import {productionFinance} from '../firebase.js'
import EmailControls from './EmailControls.jsx'
import {useEffect,useState} from 'react'
import {finance} from '../utils/adminFinance.js'
import {zar} from '../utils/zar.js'
import {AdminAccordion,Option} from './AdminAccordion.jsx'

const titles = {deposit:'Deposit confirmation',paid:'Final paid invoice',statement:'Updated payment statement',
  correction:'Payment correction statement',adjustment:'Booking adjustment statement'}

function PdfActions({document:doc,reference,refresh,latest}) {
  const [url,setUrl]=useState('')
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  useEffect(()=>()=>{if(url)URL.revokeObjectURL(url)},[url])
  async function run(action) {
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
        a.download=reference+'-v'+doc.version+'.pdf'
        a.click()
        setTimeout(()=>URL.revokeObjectURL(link),30000)
      }
    } catch(e) {setError(e.message)}
    finally {setBusy(false)}
  }
  return <section className="invoice-version">
    <strong>{latest?'Latest document':'Previous document'} &middot; {titles[doc.stage]} &middot; v{doc.version}</strong>
    <p>{doc.date} · {doc.status}</p>
    {doc.status==='Ready'?<>
      <button disabled={busy} onClick={()=>url?setUrl(''):run('view')}>{url?'Close PDF':'View PDF'}</button>
      <button disabled={busy} onClick={()=>run('download')}>Download PDF</button>
      {url && <><a href={url} target="_blank" rel="noopener noreferrer">Open in new tab</a>
        <iframe title={reference+' version '+doc.version} src={url}/></>}
    </>:<button disabled={busy} onClick={()=>run('retry')}>Retry generation</button>}
    <EmailControls key={doc.email?.revision} doc={doc} refresh={refresh}/>
    {error && <p role="alert">{error}</p>}
  </section>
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
  const matches=rows.filter(row=>(row.reference+' '+row.customer.name).toLowerCase().includes(query.trim().toLowerCase()))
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
      {row.refunded>0 && <p>Refunded {zar(row.refunded)} · Review any credit adjustment separately.</p>}
      {!row.documents.length && <p>No payment document prepared.</p>}
      {!!row.documents.length && !row.latestId && <p>Earlier documents do not reflect the current balance. Use the summary above.</p>}
      {[...row.documents].reverse().map(doc=><PdfActions key={doc.id+'-'+row.latestId} latest={doc.id===row.latestId} document={doc} reference={row.reference} refresh={refresh}/>)}
    </Option>)}</AdminAccordion>
  </details>
}
