import {FieldValue} from 'firebase-admin/firestore'
import {requireValid,validId} from './ledger.js'
import {getBookedNights} from './reservations.js'

// A closure is not a stay. Only its dates and opaque identifiers may be public.
export async function dateBlock(db,{action,id,revision,operationId,checkIn,checkOut,reason},actorUid) {
  requireValid(['create','read','edit','remove'].includes(action) && validId(operationId),'Invalid block operation')
  const creating=action==='create'
  const blockId=creating?operationId:id
  requireValid(validId(blockId),'Invalid block')
  const ref=db.doc('dateBlocks/'+blockId)
  return db.runTransaction(async tx=>{
    const current=(await tx.get(ref)).data()
    requireValid(creating?!current:current && current.revision===revision,'Block changed. Reopen the calendar.')
    if(action==='read')return {reason:current.reason}
    const removing=action==='remove'
    if(!removing)requireValid(typeof reason==='string' && reason.length<=500,'Use up to 500 characters.')
    const old=new Set(current?getBookedNights(current.checkIn,current.checkOut,3660):[])
    const next=new Set(removing?[]:getBookedNights(checkIn,checkOut,3660))
    const days=new Set([...old,...next])
    const locks=await tx.getAll(...Array.from(days,d=>db.doc('publicAvailability/'+d)))
    for(const lock of locks){
      const owner=lock.data()
      requireValid(old.has(lock.id)
        ? owner?.status==='blocked' && owner.blockId===blockId && owner.revision===revision
        : !lock.exists,'Dates overlap a reservation or block, or the calendar changed.')
    }
    if(!removing){
      // Include older reservations that predate public night locks.
      const stays=await tx.get(db.collection('bookings').where('checkIn','<',checkOut))
      requireValid(!stays.docs.some(d=>d.data().status==='confirmed' && d.data().checkOut>checkIn),
        'Dates overlap a confirmed reservation.')
    }
    for(const lock of locks){
      if(next.has(lock.id))tx.set(lock.ref,{status:'blocked',blockId,checkIn,checkOut,revision:operationId})
      else tx.delete(lock.ref)
    }
    if(removing)tx.delete(ref)
    else tx.set(ref,{checkIn,checkOut,reason:reason.trim(),revision:operationId,actorUid,updatedAt:FieldValue.serverTimestamp()})
    return {blockId}
  })
}
