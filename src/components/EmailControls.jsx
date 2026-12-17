import {productionFinance} from '../firebase.js'
import {useState} from 'react'
import {finance} from '../utils/adminFinance.js'

const labels={
  awaiting:'Awaiting document',queued:'Queued',processing:'Processing',captured:import.meta.env.MODE === 'owner-review'?'Test capture':'Captured locally',
  accepted:'Accepted by mail server',failed:'Failed',uncertain:'Delivery uncertain',review:'Review required'
}
const timestamp=new Intl.DateTimeFormat('en-ZA',{timeZone:'Africa/Johannesburg',dateStyle:'medium',timeStyle:'short'})

export default function EmailControls({doc,refresh}) {
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const email=doc.email
  if(!email)return null
  if(productionFinance) return <div className="invoice-email">
    Email {email.mode === 'test-recipient' ? '(test recipient)' : ''} &middot; {email.state} &middot; {email.detail}
  </div>
  const {state,to,bcc,history,detail,revision}=email
  const retry=['failed','queued'].includes(state)
  const resend=['captured','accepted','review','uncertain'].includes(state)
  const action=retry?(state==='queued'?'Process queued email':'Retry failed email'):
    state==='review'?'Approve new capture':'Resend email'
  async function submit(event) {
    event.preventDefault()
    const form=new FormData(event.currentTarget)
    const recipient=form.get('recipient').trim()
    const reason=form.get('reason').trim()
    const change=recipient!==to
    setError('')
    if((resend || change) && !reason) {
      setError('Enter a reason for this action.')
      return
    }
    const warning=state==='uncertain'?'The previous attempt may have succeeded. Confirm you reviewed it. ':''
    if(!window.confirm(warning+action+' for '+recipient+'? Test capture only. No email will be sent.'))return
    setBusy(true)
    try {
      await finance({type:retry?'retryEmail':'resendEmail',id:doc.id,revision,reason,confirmed:true,
        ...(change?{recipient}:{})})
      refresh()
    } catch(e) {setError(e.message)}
    finally {setBusy(false)}
  }
  return <div className="invoice-email">
    <strong>{doc.stage==='paid'?'Final payment':'Deposit confirmation'} email · {labels[state]}</strong>
    <div>To {to || 'Address missing'}</div>
    {bcc && <div>Business BCC · {bcc} · {labels[state]}</div>}
    {history.length>0 && <div>Last attempt · {timestamp.format(new Date(history[0].at))} SAST</div>}
    {detail && <div>{detail}</div>}
    {(retry || resend || history.length>0) && <details>
      <summary>Email controls and history</summary>
      {(retry || resend) && <form onSubmit={submit}>
        <label>Recipient address<input type="email" name="recipient" defaultValue={to} required maxLength={254}/></label>
        <label>Reason for resend or address correction<input name="reason" maxLength={250} required={resend}/></label>
        <button disabled={busy}>{action}</button>
      </form>}
      {error && <p role="alert">{error}</p>}
      {history.map((item,i)=><p key={i}>{timestamp.format(new Date(item.at))} SAST · {labels[item.state]} · {item.to}
        <br/>{item.actor}{item.reason && ' · '+item.reason}{item.detail && <><br/>{item.detail}</>}</p>)}
    </details>}
  </div>
}
