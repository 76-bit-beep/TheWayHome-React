import {randomUUID,createHash} from 'node:crypto'
import {Buffer} from 'node:buffer'
import {FieldValue} from 'firebase-admin/firestore'
import {requireValid,validId} from './ledger.js'
import {mailbox,message} from './email.js'
import {productionStore,productionPolicy,eligible} from './productionMail.js'
import {capture} from './mailTransport.js'

const stamp=()=>FieldValue.serverTimestamp()
const queue=(db,event)=>db.collection('emailQueue').doc(event)
const expired=row=>row.state==='processing' && row.startedAt.toMillis()+600000<Date.now()
export async function attachment(db,target,issued) {
  const parts=await db.getAll(...Array.from({length:issued.chunks},(_,i)=>target.collection('parts').doc(String(i))))
  const bytes=Buffer.concat(parts.map(doc=>doc.data().bytes))
  requireValid(createHash('sha256').update(bytes).digest('hex')===issued.hash,'Document integrity check failed')
  return bytes
}

// Called only in the transaction creating a new document request. Never backfill old PDFs.
export function enqueue(tx,db,account,current,id,delivery,paid) {
  if(!current.totalPaidCents || !current.agreedTotalCents) return
  const review=paid && !!current.finalEmailEvent
  const policy=productionStore(db) ? productionPolicy(db) : null
  const held=policy?.mode==='held'
  tx.create(queue(db,delivery.eventId),{documentId:id,accountId:account.id,
    to:policy?.recipient ?? delivery.to,bcc:policy?.recipient ? null : delivery.bcc,
    ...(policy ? {mode:policy.mode,release:policy.revision ?? null} : {}),
    state:held?'held':'awaiting',revision:0,review,createdAt:stamp(),detail:held?'Delivery held. No email sent.':''})
  if(paid && !review) tx.update(account,{finalEmailEvent:delivery.eventId})
}

export async function ready(tx,db,event) {
  const ref=queue(db,event)
  const row=(await tx.get(ref)).data()
  if(row?.state==='awaiting') tx.update(ref,{state:row.review?'review':'queued',
    detail:row.review?'Subsequent settlement. Review the earlier final email before resending.':''})
}

export async function status(db,event) {
  const ref=queue(db,event)
  const row=(await ref.get()).data()
  if(!row)return null
  const history=await ref.collection('attempts').orderBy('startedAt','desc').get()
  return {mode:row.mode ?? 'capture',state:expired(row)?'uncertain':row.state,to:row.to,bcc:row.bcc,revision:row.revision,
    detail:expired(row)?'Processing stopped without confirmation. Review before resending.':row.detail,
    history:history.docs.map(doc=>{
      const a=doc.data()
      return {state:a.state,at:a.startedAt.toDate().toISOString(),to:a.to,actor:a.actor,reason:a.reason,detail:a.detail}
    })}
}

const details={
  failed:'Mail server rejected the submission. Check the recipient and configuration.',
  uncertain:'Acceptance could not be established. Check with the mail server before resending.',
  accepted:'Accepted by mail server. Delivery unconfirmed.',
  captured:'Local test capture only. No email sent.'
}

async function claim(db,event,action) {
  const ref=queue(db,event)
  const attempt=ref.collection('attempts').doc(action?.operationId ?? randomUUID())
  return db.runTransaction(async tx=>{
    const row=(await tx.get(ref)).data()
    if(!row)return null
    if(!action && row.state!=='queued')return null
    const state=expired(row)?'uncertain':row.state
    if(action) {
      requireValid(action.revision===row.revision && action.id===row.documentId,'Email changed. Refresh invoices.')
      const allowed={retryEmail:['failed','queued'],resendEmail:['captured','accepted','uncertain','review']}
      requireValid(allowed[action.type]?.includes(state),'Email is not available for this action')
    }
    const account=(await tx.get(db.collection('bookingAccounts').doc(row.accountId))).data()
    const target=db.collection('issuedDocuments').doc(row.documentId)
    const issued=(await tx.get(target)).data()
    requireValid(issued?.delivery.eventId===event && issued.accountId===row.accountId,'Document unavailable')
    if(productionStore(db) && (!eligible(row,productionPolicy(db)) || !issued.production || issued.ownerReview ||
      !account.productionBooking || account.reconciliation || account.documentVersion!==issued.version ||
      (row.mode==='live' && (row.to!==issued.delivery.to || row.bcc!==issued.delivery.bcc)))) {
      tx.update(ref,{state:'held',detail:'Delivery held. Check document and release.'})
      return null
    }
    if(!action && (account.cancelledAt || account.documentVersion!==issued.version || (account.editRevision ?? null)!==(issued.editRevision ?? null) ||
      account.totalPaidCents!==issued.totalPaidCents ||
      (account.totalRefundedCents || 0)!==issued.totalRefundedCents)) {
      tx.update(ref,{state:'review',detail:'Booking or payments changed before delivery. Review the document.'})
      return null
    }
    const to=action?.recipient ?? row.to
    const revision=row.revision+1
    if(expired(row)) tx.update(ref.collection('attempts').doc(row.attempt),{state:'uncertain',detail:details.uncertain})
    const update={state:'processing',startedAt:stamp(),revision,to,detail:''}
    tx.create(attempt,{...update,actor:action?.actor ?? 'automatic',reason:action?.reason ?? '',
      previousRecipient:row.to,action:action?.type ?? 'automatic',hash:issued.hash,bcc:row.bcc})
    tx.update(ref,{...update,attempt:attempt.id})
    return {ref,attempt,target,issued,to}
  })
}

export async function processEmail(db,event,transport=capture,action=null) {
  if(productionStore(db)) {
    requireValid(!action,'Manual production sending disabled','failed-precondition')
    transport=productionPolicy(db).transport
  }
  const job=await claim(db,event,action)
  if(!job)return
  const {ref,attempt,target,issued,to}=job
  let result,detail
  if(!mailbox(to) || (issued.stage==='paid' && !mailbox(issued.delivery.bcc))) {
    result={state:'failed'}
    detail='Invalid or missing recipient or business copy address.'
  } else {
    let mail
    try { mail=message(issued,await attachment(db,target,issued),to) }
    catch {
      result={state:'failed'}
      detail='Unable to verify the document or email details.'
    }
    if(mail) {
      try { result=await transport(mail) }
      catch { result={state:transport===capture?'failed':'uncertain'} }
    }
  }
  const state=Object.hasOwn(details,result?.state)?result.state:'uncertain'
  const description=issued.ownerReview && state==='captured' ? 'Test capture only. No email sent.' : details[state]
  const outcome={state,detail:detail ?? description,finishedAt:stamp()}
  await db.runTransaction(async tx=>{
    const row=(await tx.get(ref)).data()
    if(row.attempt!==attempt.id || row.state!=='processing')return
    if(state==='captured') {
      for(let offset=0;offset<result.mime.length;offset+=500000) {
        tx.create(attempt.collection('capture').doc(String(offset)),{bytes:result.mime.subarray(offset,offset+500000)})
      }
    }
    tx.update(attempt,outcome)
    tx.update(ref,outcome)
  })
}

export async function emailAction(db,data,actor) {
  requireValid(!productionStore(db),'Manual production sending disabled','failed-precondition')
  const {id,operationId,type,recipient,reason,revision,confirmed}=data
  requireValid(validId(id) && validId(operationId) && Number.isSafeInteger(revision) &&
    ['retryEmail','resendEmail'].includes(type) && Object.keys(data).every(key=>
      ['id','operationId','type','recipient','reason','revision','confirmed'].includes(key)),'Invalid email action')
  requireValid(recipient===undefined || mailbox(recipient),'Enter one valid recipient address')
  requireValid(typeof reason==='string' && reason.length<=250 &&
    (!(type==='resendEmail' || recipient!==undefined) || (confirmed===true && reason.trim())),
  'Confirmation and an audit reason are required')
  const delivery=(await db.collection('issuedDocuments').doc(id).get()).data()?.delivery
  requireValid(delivery && (await queue(db,delivery.eventId).get()).exists,'No email event for this document')
  await processEmail(db,delivery.eventId,capture,{...data,actor})
  return {updated:true}
}
