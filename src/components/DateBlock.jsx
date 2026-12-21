import {useEffect,useRef,useState} from 'react'
import {finance} from '../utils/adminFinance.js'

export default function DateBlock({block,close,saved}) {
  const {blockId:id,revision}=block
  const dialog=useRef(null)
  const [from,setFrom]=useState(block.checkIn||'')
  const [until,setUntil]=useState(block.checkOut||'')
  const [reason,setReason]=useState(id?null:'')
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const nights=(Date.parse(until)-Date.parse(from))/86400000
  useEffect(()=>{
    const node=dialog.current
    node.showModal()
    let active=true
    if(id)finance({type:'dateBlock',action:'read',id,revision})
      .then(data=>{if(active)setReason(data.reason)})
      .catch(e=>{if(active)setError(e.message)})
    return ()=>{active=false;node.close()}
  },[id,revision])
  async function save(action){
    if(busy || (action==='remove' && !window.confirm('Remove this block and release its nights?')))return
    setBusy(true)
    setError('')
    try {
      await finance({type:'dateBlock',action,...(id?{id,revision}:{}),checkIn:from,checkOut:until,reason})
      saved(action==='remove'?block.checkIn:from)
    }catch(e){setError(e.message);setBusy(false)}
  }
  const title=id?'Edit Date Block':'Block Dates'
  return <dialog className="date-block" ref={dialog} aria-label={title} onCancel={e=>{e.preventDefault();if(!busy)close()}}>
    <h3>{title}</h3>
    <form onSubmit={e=>{e.preventDefault();if(nights>0)save(id?'edit':'create')}}>
      <label>From date<input type="date" required value={from} onChange={e=>setFrom(e.target.value)}/></label>
      <label>Until date<input type="date" required min={from} value={until} onChange={e=>setUntil(e.target.value)}/>
        <small>Available again on this date.</small></label>
      <label>Reason (optional, administrators only)<textarea maxLength={500} disabled={reason===null}
        value={reason??''} onChange={e=>setReason(e.target.value)}/></label>
      <strong aria-live="polite">{from && until && !(nights>0)?'Choose a later end date.':
        (nights>0?nights:0)+(nights===1?' night':' nights')+' blocked'}</strong>
      {error && <span role="alert">{error}</span>}
      <button disabled={busy || reason===null || !(nights>0)}>{id?'Save Changes':title}</button>
      {id && <button className="remove" disabled={busy || reason===null} type="button" onClick={()=>save('remove')}>Remove Block</button>}
      <button className="back" type="button" disabled={busy} onClick={close}>Cancel</button>
    </form>
  </dialog>
}
