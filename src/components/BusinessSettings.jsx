import {useEffect,useState} from 'react'
import {AdminAccordion,Option} from './AdminAccordion.jsx'
import {finance} from '../utils/adminFinance.js'
import {decimal,hundredths} from '../utils/depositInput.js'
import './Invoices.css'

const groups = {
  'Business Information':{name:'Business name',address:'Address',email:'Email',phone:'Telephone',mobile:'Mobile / WhatsApp',website:'Website'},
  'Banking Details':{bank:'Bank name',holder:'Account holder',number:'Account number',accountType:'Account type',branch:'Branch code',instructions:'Payment instructions'},
  'Booking and Invoice Preferences':{depositBps:'Default required deposit (%)',days:'Balance due days before check-in',prefix:'Invoice prefix',copy:'Business email copy address'}
}

export default function BusinessSettings({onLoad,onError}) {
  const [open,setOpen]=useState(false)
  const [config,setConfig]=useState(null)
  const [busy,setBusy]=useState(false)
  const [message,setMessage]=useState('')
  useEffect(()=>{
    let active=true
    finance({type:'business'}).then(data=>{
      if(active) {
        setConfig({...data,values:{...data.values,depositBps:decimal(data.values.depositBps)}})
        onError(false)
        onLoad(data.values.depositBps)
      }
    }).catch(error=>{if(active){setMessage(error.message); onError(true)}})
    return ()=>{active=false}
  },[onLoad,onError])
  async function save(event) {
    event.preventDefault()
    const {values,version}=config
    setBusy(true)
    try {
      const result=await finance({type:'saveBusiness',version,values:{...values,
        days:values.days==='' ? null : Number(values.days),depositBps:hundredths(values.depositBps)}})
      setConfig({...config,version:result.version})
      onLoad(result.values.depositBps)
      setMessage('Business settings saved.')
    } catch(error) {setMessage(error.message)}
    finally {setBusy(false)}
  }
  return <section className="business-settings">
    <button className="price-trigger" type="button" aria-expanded={open} aria-controls="business-form"
      onClick={()=>setOpen(!open)}>Business Settings</button>
    <form className="invoice-form" hidden={!open} id="business-form" onSubmit={save} noValidate>
      {config && <><AdminAccordion>
        {Object.entries(groups).map(([title,fields])=><Option key={title} title={title}>
          {Object.entries(fields).map(([field,label])=><label key={field}>{label}
            <input disabled={busy} maxLength={254} value={config.values[field]}
              inputMode={['days','branch','number'].includes(field)?'numeric':field==='depositBps'?'decimal':undefined}
              onChange={event=>{
                setMessage('')
                setConfig({...config,values:{...config.values,[field]:event.target.value}})
              }}/>
          </label>)}
          {fields.bank && <small>Enter bank and account number together. Holder, type and branch are optional. Payment instructions appear on outstanding balances.</small>}
          {fields.days && <small>Last-minute balances are due immediately. Changes apply to new agreements.</small>}
        </Option>)}
      </AdminAccordion>
      <button className="invoice-action" disabled={busy}>Save business settings</button></>}
      <p role="status">{message}</p>
    </form>
  </section>
}

export function BillingDetails({account,submit}) {
  return <details className="invoice-form">
    <summary>Billing details and payment deadline</summary>
    <form onSubmit={event=>{
      event.preventDefault()
      const {deadline,...customer}=Object.fromEntries(new FormData(event.currentTarget))
      submit({type:'billing',revision:account.revision,customer,deadline},'Billing details saved.')
    }}>
      {Object.entries({name:'Customer name',email:'Customer email',address:'Billing address',vat:'Customer VAT number'}).map(([key,label])=>
        <label key={key}>{label}<input name={key} type={key==='email'?'email':'text'} required={key==='name'}
          maxLength={254} defaultValue={account.customer[key]}/></label>)}
      <label>Payment deadline<input type="date" name="deadline" required defaultValue={account.deadline}/></label>
      <small>Issued documents keep their original details.</small>
      <button>Save billing details</button>
    </form>
  </details>
}
