import {useEffect,useRef,useState} from 'react'
import {finance} from '../utils/adminFinance.js'

const choiceKey=b=>b.blockId+':'+b.revision

export default function DateBlock({block,blocks,close,saved}) {
  const [choice,setChoice]=useState('')
  const selected=block.unblock?blocks.find(b=>choiceKey(b)===choice):block
  const {blockId:id,revision}=selected??{}
  const dialog=useRef(null)
  const [from,setFrom]=useState(block.checkIn||'')
  const [until,setUntil]=useState(block.checkOut||'')
  const [reason,setReason]=useState(id || block.unblock?null:'')
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const nights=(Date.parse(until)-Date.parse(from))/86400000
  useEffect(()=>{
    const node=dialog.current
    node.showModal()
    return ()=>node.close()
  },[])
  useEffect(()=>{
    let active=true
    if(id)finance({type:'dateBlock',action:'read',id,revision})
      .then(data=>{if(active)setReason(data.reason)})
      .catch(e=>{if(active)setError(e.message)})
    return ()=>{active=false}
  },[id,revision])
  async function save(action){
    if(busy)return
    if(action==='remove' && (!id || reason===null || !window.confirm(
      'Remove this block and release its nights? From '+selected.checkIn+' until '+selected.checkOut+' (exclusive).'
    )))return
    setBusy(true)
    setError('')
    try {
      await finance({type:'dateBlock',action,...(id?{id,revision}:{}),checkIn:from,checkOut:until,reason})
      saved(action==='remove'?selected.checkIn:from)
    }catch(e){setError(e.message);setBusy(false)}
  }
  const title=block.unblock?'Unblock Dates':id?'Edit Date Block':'Block Dates'
  return <dialog className="date-block" ref={dialog} aria-label={title} onCancel={e=>{e.preventDefault();if(!busy)close()}}>
    <h3>{title}</h3>
    <form onSubmit={e=>{e.preventDefault();if(!block.unblock && nights>0)save(id?'edit':'create')}}>
      {block.unblock?<label>Blocked date range
        <select value={selected?choice:''} disabled={busy} onChange={e=>{
          setChoice(e.target.value)
          setReason(null)
          setError('')
        }}>
          <option value="">Select a block</option>
          {[...blocks].sort((a,b)=>a.checkIn.localeCompare(b.checkIn)).map(b=>
            <option key={b.blockId} value={choiceKey(b)}>{b.checkIn} to {b.checkOut}</option>)}
        </select>
        <small>The end date is excluded.</small>
      </label>:<>
      <label>From date<input type="date" required value={from} onChange={e=>setFrom(e.target.value)}/></label>
      <label>Until date<input type="date" required min={from} value={until} onChange={e=>setUntil(e.target.value)}/>
        <small>Available again on this date.</small></label>
      <label>Reason (optional, administrators only)<textarea maxLength={500} disabled={reason===null}
        value={reason??''} onChange={e=>setReason(e.target.value)}/></label>
      <strong aria-live="polite">{from && until && !(nights>0)?'Choose a later end date.':
        (nights>0?nights:0)+(nights===1?' night':' nights')+' blocked'}</strong>
      <button disabled={busy || reason===null || !(nights>0)}>{id?'Save Changes':title}</button>
      </>}
      {error && <span role="alert">{error}</span>}
      {id && <button className="remove" disabled={busy || reason===null} type="button" onClick={()=>save('remove')}>Remove Block</button>}
      <button className="back" type="button" disabled={busy} onClick={close}>Cancel</button>
    </form>
  </dialog>
}
