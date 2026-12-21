import {productionStore} from './productionMail.js'
import {attachment,enqueue,ready,processEmail,status as emailStatus} from './delivery.js'
import {createHash} from 'node:crypto'
import {Buffer} from 'node:buffer'
import {FieldValue} from 'firebase-admin/firestore'
import {requireValid, validId} from './ledger.js'
import {defaults, businessValues, settings, deadline, today, overdue, validateSettings} from './business.js'
import {renderPdf} from './pdf.js'

const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const jobRef = (db,id) => db.collection('documentJobs').doc(id)
const documentRef = (db,id) => db.collection('issuedDocuments').doc(id)

// The payment ledger is append-only. The commit timestamp bounds the history on every retry.
export async function schedule(tx,db,account,current,stay,bookingId,operationId,audit,event,previous=null,initialAccount=null) {
  const confirming = event === 'confirm'
  const business = await settings(tx,db)
  const production = productionStore(db)
  if (production) {
    requireValid(business !== defaults,'Save the approved business settings before issuing invoices.','failed-precondition')
    validateSettings(business)
    requireValid(!current.agreement?.enabled || /^4\d{9}$/.test(current.registration),'VAT registration missing')
  }
  const day = today()
  const refund = current.refund
  const standalone = refund && !current.reference
  const refundReference = refund && (standalone ? 'RF-' : 'CN-') + operationId
  let reference = standalone ? current.refundSeries ?? refundReference : current.reference
  const due = current.deadline ?? deadline(stay.checkIn,business.days,day)
  const customer = current.customer ?? {name:stay.guestName || stay.name || 'Guest',email:stay.email || '',address:'',vat:''}
  if (confirming) {
    const year = day.slice(0,4)
    const counter = db.doc('invoiceCounters/'+year)
    const last = (await tx.get(counter)).data()?.last ?? 0
    requireValid(Number.isSafeInteger(last) && last >= 0 && last < Number.MAX_SAFE_INTEGER,'Invalid invoice sequence')
    reference = (db.databaseId === 'owner-review' ? 'TEST-' : '')+business.prefix+'-'+year+'-'+String(last+1).padStart(4,'0')
    // Manual confirmation creates the account after all transaction reads,
    // before applying the same invoice and delivery updates as any other stay.
    if (initialAccount) tx.create(account,initialAccount)
    tx.set(counter,{last:last+1})
    tx.create(db.doc('invoices/'+reference),{accountId:account.id,bookingId,...audit})
    tx.update(account,{reference,deadline:due,customer,...(production ? {productionBooking:true} : {})})
  }
  const paid = current.paymentStatus === 'paid' && current.outstandingCents === 0 && current.agreedTotalCents > 0 &&
    current.totalPaidCents === current.agreedTotalCents && !current.cancelledAt
  const version = (current.documentVersion ?? 0)+1
  const stage = paid && (confirming || event === 'payment') ? 'paid'
    : confirming && current.totalPaidCents ? 'deposit'
    : event === 'refund' || event === 'reversal' ? 'correction'
    : previous ? 'adjustment' : 'statement'
  const {checkIn=null,checkOut=null,guests=null} = stay
  const {agreedTotalCents,totalPaidCents,outstandingCents} = current
  const delivery={eventId:reference+'-'+stage+'-v'+version,to:customer.email,bcc:stage==='paid' ? business.copy : null}
  // Earlier versions may predate the delivery queue.
  let finalEmailEvent=current.finalEmailEvent
  if(stage==='paid' && !confirming && current.documentVersion && !finalEmailEvent) {
    const earlier=await tx.get(db.collection('documentJobs').where('reference','==',reference))
    finalEmailEvent=earlier.docs.find(d=>d.data().stage==='paid')?.data().delivery.eventId
  }
  if (['deposit','paid'].includes(stage) && !current.reconciliation && (!production || confirming || current.productionBooking)) {
    enqueue(tx,db,account,{...current,finalEmailEvent},operationId,delivery,paid)
  }
  tx.create(jobRef(db,operationId),{...audit,...(production ? {production:true} : {}),...(db.databaseId === 'owner-review' ? {ownerReview:true} : {}),version,stage,reference,accountId:account.id,
    event,bookingId,paymentStatus:current.paymentStatus,cancelled:!!current.cancelledAt,
    ...(refund ? {refund:{...refund,reference:refundReference,invoice:current.reference ?? null}} : {}),
    guest:{name:stay.guestName ?? customer.name,email:stay.email ?? '',phone:stay.phone ?? ''},
    quotedTotalCents:Math.round((stay.originalQuotedTotal ?? stay.quotedTotal ?? agreedTotalCents/100)*100),
    previousTotalCents:previous?.agreedTotalCents ?? null,previousDepositCents:previous?.requiredDepositCents ?? null,
    editRevision:current.editRevision ?? null,
    business,customer,checkIn,checkOut,guests,deadline:due,agreement:current.agreement ?? null,
    registration:current.registration || '',requiredDepositCents:current.requiredDepositCents ?? null,
    agreedTotalCents,totalPaidCents,outstandingCents:current.cancelledAt ? 0 : outstandingCents,totalRefundedCents:current.totalRefundedCents ?? 0,
    delivery})
  tx.update(account,{documentVersion:version,...(standalone ? {refundSeries:reference} : {})})
}

export async function generate(db,id,render = renderPdf) {
  const job = jobRef(db,id)
  const target = documentRef(db,id)
  const snapshot = (await job.get()).data()
  if (!snapshot) return
  const event=snapshot.delivery.eventId
  if((await target.get()).exists) return snapshot.refund ? undefined : processEmail(db,event)
  try {
    const ledger = db.collection('bookingAccounts').doc(snapshot.accountId).collection('payments')
    const records = await ledger.where('recordedAt','<=',snapshot.recordedAt).orderBy('recordedAt').get()
    const history = records.docs.map(doc => {
      const row = doc.data()
      return {id:doc.id,type:row.type,amountCents:row.amountCents,receivedOn:row.receivedOn || null,
        refundedOn:row.refundedOn || null,method:row.method || '',reference:row.reference || '',
        depositChange:row.depositChange || 0,reverses:row.reverses || null,
        settled:row.summary?.outstandingCents === 0,date:row.recordedAt.toDate().toISOString()}
    })
    const issued = today(snapshot.recordedAt.toMillis())
    const bytes = Buffer.from(await render({...snapshot,issued,history}))
    await db.runTransaction(async tx => {
      if ((await tx.get(target)).exists) return
      if (!snapshot.refund) await ready(tx,db,event)
      let chunks = 0
      for (let offset=0;offset<bytes.length;offset+=500000) {
        tx.create(target.collection('parts').doc(String(chunks++)),{bytes:bytes.subarray(offset,offset+500000)})
      }
      tx.create(target,{...snapshot,issued,hash:hash(bytes),chunks,generatedAt:FieldValue.serverTimestamp()})
    })
  } catch {
    await db.collection('documentFailures').doc(id).set({failedAt:FieldValue.serverTimestamp()})
    throw Error('PDF generation failed')
  }
  // Email failures cannot change the issued document or ledger.
  if (!snapshot.refund) await processEmail(db,event).catch(()=>{})
}

async function list(db) {
  const [refs,jobs] = await Promise.all([db.collection('invoices').get(),db.collection('documentJobs').get()])
  // Group refund-only histories without allocating an invoice or advancing its counter.
  const groups = new Map(refs.docs.map(doc=>[doc.id,doc.data()]))
  const documents = await Promise.all(jobs.docs.map(async doc => {
    const {refund,accountId,bookingId,customer} = doc.data()
    if (refund && !refund.invoice) groups.set(doc.data().reference,{accountId,bookingId,customer})
    const {reference,version,stage,recordedAt,agreedTotalCents,totalPaidCents,requiredDepositCents,totalRefundedCents} = doc.data()
    const issued = (await documentRef(db,doc.id).get()).data()
    const status = issued ? 'Ready' : (await db.doc('documentFailures/'+doc.id).get()).exists ? 'Failed' : 'Pending'
    return {id:doc.id,reference,version,stage,status,agreedTotalCents,totalPaidCents,requiredDepositCents,totalRefundedCents,
      ...(refund ? {refundReference:refund.reference,title:refund.invoice?'Credit note':'Refund confirmation'} : {}),
      email:refund ? null : await emailStatus(db,doc.data().delivery.eventId),date:today(recordedAt.toMillis()),hash:issued?.hash ?? ''}
  }))
  return Promise.all([...groups].map(async ([reference,{accountId,bookingId,customer}]) => {
    const a = (await db.collection('bookingAccounts').doc(accountId).get()).data()
    const cancelled = !!a.cancelledAt
    const balance = cancelled ? 0 : a.outstandingCents
    const versions=documents.filter(d=>d.reference===reference).sort((a,b)=>a.version-b.version)
    const latest=versions.at(-1)
    const current=latest && latest.version===a.documentVersion && latest.agreedTotalCents===a.agreedTotalCents &&
      latest.totalPaidCents===a.totalPaidCents && latest.requiredDepositCents===(a.requiredDepositCents ?? null) &&
      latest.totalRefundedCents===(a.totalRefundedCents ?? 0)
    return {reference,bookingId,latestId:current ? latest.id : null,customer:a.customer ?? customer,total:a.agreedTotalCents,received:a.totalPaidCents,
      balance,status:cancelled ? 'Cancelled' : a.paymentStatus==='paid' && balance===0 && a.totalPaidCents===a.agreedTotalCents && a.agreedTotalCents>0 ? 'PAID IN FULL'
        : a.totalRefundedCents && !a.totalPaidCents ? 'Fully refunded' : a.paymentStatus.replaceAll('_',' '),
      deadline:a.deadline ?? null,overdue:overdue(a.deadline,balance),refunded:a.totalRefundedCents || 0,
      documents:versions}
  }))
}
export async function documents(db,command,actorUid) {
  const {type,id,operationId,values,version} = command
  requireValid(validId(operationId),'Invalid operation')
  const config = db.doc('privateBusiness/settings')
  if (type === 'business') {
    const saved = (await config.get()).data()
    return {values:businessValues(saved?.values),version:saved?.version ?? null}
  }
  if (type === 'saveBusiness') {
    validateSettings(values)
    return db.runTransaction(async tx=>{
      const current = (await tx.get(config)).data()
      requireValid((current?.version ?? null) === version,'Settings changed. Reload first.')
      // Only the rate used by the public quotation belongs in public pricing.
      const pricing = db.doc('pricingSettings/default')
      const price = await tx.get(pricing)
      if (price.exists && price.data().depositBps !== values.depositBps) {
        tx.update(pricing,{depositBps:values.depositBps})
      }
      tx.set(config,{values,version:operationId,actorUid,updatedAt:FieldValue.serverTimestamp()})
      return {values,version:operationId}
    })
  }
  if (type === 'invoices') return list(db)
  requireValid(validId(id) && (await jobRef(db,id).get()).exists,'Unknown document')
  if (type === 'retryPdf') {
    await generate(db,id)
    return {ready:true}
  }
  const target = documentRef(db,id)
  const issued = (await target.get()).data()
  requireValid(issued,'Document unavailable')
  const bytes = await attachment(db,target,issued)
  return {pdf:bytes.toString('base64')}
}
