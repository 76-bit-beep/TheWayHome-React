import {preferences,validateBilling,overdue,today} from './business.js'
import {schedule} from './documents.js'
import {terms} from './pricing.js'
import {authoritativeQuote} from './pricingStore.js'
import {requirement, remainingDeposit} from './deposit.js'
import {createHash, randomUUID} from 'node:crypto'
import {checkRequestConflict, confirm, prepareCancellation, manualRequest, editBooking} from './reservations.js'
import {FieldValue} from 'firebase-admin/firestore'
import {isDeepStrictEqual} from 'node:util'
import {cents, historicalAmount, agreedCents, post, requireValid, summarize} from './ledger.js'

function check(condition, message) {
  requireValid(condition, message, 'failed-precondition')
}

async function archiveReady(tx,db,stay,a,history) {
  if (stay.status!=='confirmed' || stay.archived || !stay.checkOut || stay.checkOut>=today() ||
      !a || a.cancelledAt || a.currency!=='ZAR' || a.outstandingCents!==0 ||
      a.totalPaidCents!==a.agreedTotalCents || !['paid','complimentary'].includes(a.paymentStatus) ||
      history.reduce((sum,e)=>sum+e.amountCents,0)!==a.totalPaidCents ||
      history.reduce((sum,e)=>e.type==='refund'?sum-e.amountCents:sum,0)!==(a.totalRefundedCents??0)) return false
  if (!a.documentVersion) return !a.reference
  const issued=await tx.get(db.collection('issuedDocuments').where('accountId','==',stay.accountId))
  const latest=issued.docs.find(doc=>doc.data().version===a.documentVersion)?.data()
  return issued.size===a.documentVersion && latest?.totalPaidCents===a.totalPaidCents &&
    latest.agreedTotalCents===a.agreedTotalCents && latest.totalRefundedCents===(a.totalRefundedCents??0)
}

function validatedDeposit(total, command) {
  const next = requirement(total, command.unit, command.value)
  check(next, 'Enter a percentage from 0 to 100 or an amount within the agreed price')
  const zeroApproved = total > 0 && next.requiredDepositCents === 0
  check(command.zeroApproved === zeroApproved, 'Explicit zero-deposit approval required')
  check(!zeroApproved || command.reason.trim(), 'An audit reason is required')
  return {...next, zeroApproved}
}

function referenceDoc(account, reference) {
  const key = createHash('sha256').update(reference.trim().toLowerCase()).digest('hex')
  return account.collection('references').doc(key)
}

function reconcile(tx, snapshot, account, command, audit) {
  const {operationId, mode, entries, zeroApproved, notes} = command
  const record = snapshot.data()
  const total = historicalAmount(command.price)
  check(record.agreedTotal == null || record.agreedTotal === total / 100, 'Original agreed price mismatch')
  const deposit = command.deposit === '' ? {} : requirement(total, 'amount', historicalAmount(command.deposit))
  let received = 0
  entries.forEach((entry, sequence) => {
    const id = randomUUID()
    const amountCents = cents(entry.amount)
    received += amountCents
    if (entry.reference) tx.create(referenceDoc(account, entry.reference), {operationId:id, ...audit})
    tx.create(account.collection('payments').doc(id), {
      ...audit, historical:true, reconciliationId:operationId, sequence, amountCents,
      type:mode === 'opening' ? 'opening' : 'payment', depositChange:0,
      receivedOn:entry.receivedOn || null, method:entry.method || null, reference:entry.reference || null
    })
  })
  const summary = summarize(total, received, 0)
  tx.create(account, {
    ...summary, ...deposit, zeroApproved, currency:'ZAR', bookingId:snapshot.id, requestId:null,
    sourceCreatedAt:snapshot.createTime, revision:operationId, createdBy:audit.actorUid,
    createdAt:audit.recordedAt, reconciliation:{...audit, mode, notes, operationId}
  })
  // Keep the reservation's original price, dates and status intact.
  tx.update(snapshot.ref, {accountId:account.id, financeRevision:operationId, reconciledTotalCents:total})
  return {accountId:account.id, ...summary}
}

// One immutable command receipt per UUID, including the original response for retries.
export function execute(db, command, actorUid) {
  const {source, sourceId, operationId, type} = command
  const sourceRef = db.collection(source).doc(sourceId)
  const receipt = db.collection('financialOperations').doc(operationId)
  const audit = {actorUid, recordedAt: FieldValue.serverTimestamp()}
  return db.runTransaction(async tx => {
    const finish = result => {
      tx.create(receipt, {command, result, ...audit})
      return result
    }
    const previous = (await tx.get(receipt)).data()
    if (previous) {
      requireValid(previous.actorUid === actorUid && isDeepStrictEqual(previous.command, command),
        'Operation ID already used', 'already-exists')
      return previous.result
    }
    const snapshot = await tx.get(sourceRef)
    const record = snapshot.data()
    if (type === 'manual') {
      check(!record, 'Manual request already exists')
      const accountId = source + '_' + sourceId
      const quote = await authoritativeQuote(db, tx, command)
      const original = quote.snapshot
      check(original.version === command.version && quote.total === command.originalQuotedTotal, 'Pricing changed. Review the quotation.')
      const agreement = terms(command.agreedTotal, original, original.version, command.method)
      check(agreement, 'Invalid VAT method or total')
      const total = agreement.grossCents
      const {deadline,registration,depositBps} = await preferences(tx,db,command.checkIn)
      const deposit = validatedDeposit(total, command)
      const confirming = command.manualStatus === 'confirmed'
      if (command.manualStatus) {
        check(command.unit === 'percentage' && command.value === (total ? depositBps : 0) &&
          !command.zeroApproved, 'Deposit settings changed. Refresh and review the booking.')
      }
      const account = db.collection('bookingAccounts').doc(accountId)
      const request = {...manualRequest(command, audit.recordedAt),
        ...(db.databaseId === 'owner-review' ? {ownerReview:true} : {}),
        quotation:original, quotedTotal:original.grossCents / 100, agreedTotal:total / 100, accountId, financeRevision: operationId}
      const initial = {
        requestId: sourceId, bookingId: null, manualCreation: true, deadline, registration, sourceCreatedAt: audit.recordedAt, currency: 'ZAR',
        ...summarize(total, 0, 0), ...deposit, agreement:{...agreement,...deposit}, depositUnit:command.unit, revision: operationId,
        createdBy: actorUid, createdAt: audit.recordedAt
      }
      const payment = command.receipt && {...command.receipt, type:'payment', source, sourceId, operationId}
      if (payment && !confirming) await checkRequestConflict(tx, db, request, false)
      const entry = payment && post(initial, payment)
      if (entry) Object.assign(initial, entry.summary)
      const below = confirming && initial.totalPaidCents < deposit.requiredDepositCents
      if (command.manualStatus) {
        check(command.belowApproved === below, 'Authorise confirmation below the required deposit.')
        if (below) initial.depositAuthorisation = {...audit, operationId,
          requiredDepositCents:deposit.requiredDepositCents, receivedCents:initial.totalPaidCents}
      }
      let result = {requestId:sourceId}
      if (confirming) {
        result = {...result, ...await confirm(tx,db,snapshot,account,initial,command,audit,request)}
      } else {
        tx.create(sourceRef,request)
        tx.create(account,initial)
      }
      if (entry) {
        tx.create(referenceDoc(account,payment.reference), {operationId,...audit})
        tx.create(account.collection('payments').doc(operationId), {...payment,...audit,...entry})
        result.paymentId = operationId
      }
      return finish(result)
    }
    check(record, 'Reservation not found')
    const request = source === 'bookingRequests'
    const accountId = record.accountId ?? source + '_' + sourceId
    const account = db.collection('bookingAccounts').doc(accountId)
    const current = (await tx.get(account)).data()
    check(!record.accountId || current, 'Linked account missing')
    if (current) {
      check(request ? current.requestId === sourceId : current.bookingId === sourceId,
        'Account link mismatch')
      if (request || !current.requestId) {
        // For atomic manual creation the snapshot createTime isn't available until commit.
        if (current.manualCreation) {
          check(record.source === 'manual' && record.accountId === account.id &&
            record.agreedTotal === current.agreedTotalCents / 100 &&
            current.sourceCreatedAt.isEqual(record.createdAt), 'Source has changed')
        } else {
          check(current.sourceCreatedAt.isEqual(snapshot.createTime), 'Source has changed')
        }
      } else {
        check(record.requestId === current.requestId && record.accountId === account.id
          && record.agreedTotal === current.agreedTotalCents / 100, 'Reservation mismatch')
      }
    }

    const payments = account.collection('payments')
    if (type==='archive' || type==='restore') {
      const archive=type==='archive'
      check(!request && record.status==='confirmed' && !!record.archived!==archive &&
        current?.revision===command.revision && (record.archiveRevision??null)===command.archiveRevision,
      'Booking changed. Reopen this reservation.')
      if (archive) {
        const entries=await tx.get(payments)
        check(await archiveReady(tx,db,record,current,entries.docs.map(doc=>doc.data())),
          'Check the checkout date, payments and issued documents before archiving.')
      }
      // Only list membership changes. Past night ownership and financial revisions stay intact.
      tx.update(sourceRef,{archived:archive,archiveRevision:operationId,archiveChangedAt:audit.recordedAt,archiveChangedBy:actorUid})
      return finish({archived:archive})
    }
    check(!record.archived || type==='inspect' || type==='overview','Restore this booking before making changes.')
    if (type === 'reconcile') {
      check(!request && ['confirmed','cancelled'].includes(record.status) &&
        (record.currency == null || record.currency === 'ZAR'), 'Historical ZAR reservation required')
      check(!current && !record.accountId && !record.financeRevision, 'Account already exists')
      check((await tx.get(payments.limit(1))).empty, 'Existing payment history needs review')
      return finish(reconcile(tx, snapshot, account, command, audit))
    }
    if (type === 'inspect' || type === 'overview') {
      if (!current) return {...(request && type === 'inspect' ? {defaultBps:(record.paymentTerms ?? await preferences(tx,db,record.checkIn)).depositBps} : {}),paymentStatus: request && record.quotation ? 'unpaid' : 'unknown', history: []}
      const view = {
        ...(current.deadline ? {deadline:current.deadline,overdue:overdue(current.deadline,current.outstandingCents),
          customer:current.customer ?? {name:record.guestName || '',email:record.email || '',address:'',vat:''}} : {}),
        ...summarize(current.agreedTotalCents, current.totalPaidCents, current.depositCents),
        totalRefundedCents: current.totalRefundedCents ?? 0,
        totalReceivedCents: current.totalPaidCents + (current.totalRefundedCents ?? 0),
        requiredDepositCents: current.requiredDepositCents ?? null,
        depositUnit: current.depositUnit ?? (current.requiredDepositCents == null ? null : 'amount'),
        depositBps: current.depositBps ?? null, zeroApproved: current.zeroApproved === true,
        ...(current.depositAuthorisation ? {belowDepositAuthorised:true} : {}),
        agreement: current.agreement ?? null,
        revision: current.revision ?? null
      }
      if (type === 'overview') return view
      const history = (await tx.get(payments.orderBy('recordedAt'))).docs.map(doc => {
        const {amountCents, reference, receivedOn, method, reason, recordedAt} = doc.data()
        const {type, historical, sequence, refundedOn, actorUid, reverses, depositChange, summary} = doc.data()
        return {id:doc.id, type, historical:!!historical, sequence:sequence ?? 0,
          refundedOn:refundedOn ?? null, actorUid:actorUid ?? null, reverses: reverses ?? null, depositChange: depositChange ?? 0,
          settled: summary?.outstandingCents === 0, amountCents, reference, receivedOn, method, reason, date: recordedAt.toDate().toISOString()}
      })
      const reconciliation = current.reconciliation
      return {...view, history, archiveReady:await archiveReady(tx,db,record,current,history), reconciliation:reconciliation ? {...reconciliation,
        recordedAt:reconciliation.recordedAt.toDate().toISOString()} : null}
    }
    if (type === 'editBooking') {
      return finish(await editBooking(tx,db,snapshot,account,current,command,audit))
    }
    if (type === 'cancel') {
      check(!request, 'Select a confirmed reservation')
      check(command.revision === undefined || command.revision === (current?.revision ?? null), 'Account changed. Refresh first.')
      const apply = await prepareCancellation(tx, db, snapshot, account, current, audit)
      return finish(apply())
    }
    check(request ? record.status === 'pending' && !record.bookingId
      : (record.status === 'confirmed' || (type === 'refund' && record.status === 'cancelled'))
        && (record.currency === 'ZAR' || (record.currency == null && current?.reconciliation)),
    'Reservation no longer active')
    const refundDecline = request && type === 'refund'
    const conflictDecline = refundDecline || (type === 'decline' && command.conflict)
    const declined = {status:'declined', declinedAt:audit.recordedAt, declinedBy:actorUid,
      ...(conflictDecline ? {declinedForConflict:true} : {})}
    if (conflictDecline) {
      check(!current?.bookingId, 'Request already confirmed')
      await checkRequestConflict(tx, db, record, true)
    }
    if (request && type === 'payment' && !command.confirmBooking) {
      await checkRequestConflict(tx, db, record, false)
    }
    if (type === 'billing') {
      check(current?.deadline && current.revision === command.revision,'Account changed. Refresh first.')
      validateBilling(command.customer)
      const changes = {deadline:command.deadline,customer:command.customer}
      tx.create(account.collection('billingChanges').doc(operationId),{...changes,...audit})
      tx.update(account,{...changes,revision:operationId})
      tx.update(sourceRef,{financeRevision:operationId})
      return finish(changes)
    }
    if (type === 'decline') {
      check(request && !current?.totalPaidCents, 'Resolve recorded payments before declining')
      tx.update(sourceRef, declined)
      return finish({declined: true})
    }
    if (type === 'confirm') {
      check(request && current, 'Set the agreed price and record payment first')
      return finish(await confirm(tx, db, snapshot, account, current, command, audit))
    }
    if (type === 'amendVat') {
      const prior = current?.agreement
      check(request && prior?.enabled && current.revision === command.revision && !current.totalPaidCents
        && (await tx.get(payments.limit(1))).empty, 'Only unpaid pending agreements without history can change')
      const next = terms(prior.baseCents / 100, prior, prior.version, command.method)
      check(next && next.method !== prior.method, 'Invalid VAT change')
      const unit = current.depositUnit
      const value = unit === 'amount' ? current.requiredDepositCents : current.depositBps
      const deposit = validatedDeposit(next.grossCents, {unit, value, zeroApproved:current.zeroApproved, reason:command.reason})
      const agreement = {...next,...deposit}
      tx.create(account.collection('agreementChanges').doc(operationId), {...audit, prior, agreement, reason:command.reason})
      tx.update(account, {...summarize(next.grossCents,0,0), ...deposit, agreement, revision:operationId})
      tx.update(sourceRef, {agreedTotal:next.grossCents / 100, financeRevision:operationId})
      return finish(agreement)
    }
    if (type === 'configure') {
      check(current && current.agreedTotalCents > 0, 'A priced account is required')
      check((current.revision ?? null) === command.revision, 'Account changed. Refresh first.')
      const change = validatedDeposit(current.agreedTotalCents, command)
      const hasHistory = !(await tx.get(payments.limit(1))).empty
      check(!hasHistory || command.reason.trim(), 'An audit reason is required')
      if (!request && current.reference) {
        await schedule(tx,db,account,{...current,...change,
          agreement:current.agreement ? {...current.agreement,...change} : null},record,sourceId,operationId,audit,type,current)
      }
      tx.create(account.collection('depositChanges').doc(operationId), {
        ...audit, previousCents: current.requiredDepositCents ?? null,
        previousBps: current.depositBps ?? null, ...change, reason: command.reason.trim(),
        totalPaidCents: current.totalPaidCents, unit: command.unit
      })
      tx.update(account, {...change, depositUnit:command.unit,
        ...(current.agreement ? {agreement:{...current.agreement,...change}} : {}), revision: operationId, updatedAt: audit.recordedAt})
      tx.update(sourceRef, {financeRevision: operationId})
      return finish(change)
    }
    let summary
    if (type === 'open') {
      check(!current, 'Account already exists')
      check(request || (record.source === 'manual' && command.agreedTotal === 0 && record.agreedTotal === 0),
        'Agreed price mismatch')
      check(!record.financeRevision && (record.currency == null || record.currency === 'ZAR'),
        'Existing financial details require review')
      const original = request && record.quotation
      const agreement = original ? terms(command.agreedTotal, original, original.version, command.method) : null
      check(original ? !!agreement : command.method === undefined, 'Invalid VAT terms')
      summary = summarize(agreement?.grossCents ?? agreedCents(command.agreedTotal), 0, 0)
      check(record.agreedTotal == null || record.agreedTotal === summary.agreedTotalCents / 100,
        'Original agreed price mismatch')
      const prefs = record.paymentTerms ?? await preferences(tx,db,record.checkIn)
      const deposit = requirement(summary.agreedTotalCents,'percentage',command.agreedTotal ? prefs.depositBps : 0)
      check(!command.agreedTotal || deposit.requiredDepositCents > 0,'Deposit rounds to zero. Review settings.')
      tx.create(account, {
        deadline:prefs.deadline,registration:original ? prefs.registration : '',
        requestId: request ? sourceId : null, bookingId: request ? null : sourceId,
        sourceCreatedAt: snapshot.createTime, currency: 'ZAR', ...summary,
        ...(agreement ? {agreement:{...agreement,...deposit}, depositUnit:'percentage', zeroApproved:false} : {}),
        ...deposit,
        revision: operationId, createdBy: actorUid, createdAt: audit.recordedAt
      })
      tx.update(sourceRef, {accountId, agreedTotal: summary.agreedTotalCents / 100, financeRevision: operationId})
    } else {
      check(current, 'Missing account')
      let original, referenceMarker
      if (type === 'payment' || type === 'refund') {
        if (type === 'refund') {
          check((current.revision ?? null) === command.revision, 'Account changed. Refresh first.')
          if (refundDecline) {
            check(command.decline === true && command.acknowledged === true &&
              current.totalPaidCents === cents(command.amount), 'Record the full remaining refundable amount.')
          }
        }
        if (command.shortcut) {
          const due = command.shortcut === 'full' ? current.outstandingCents : remainingDeposit(current)
          check(due === cents(command.amount), 'Amount changed. Refresh before recording payment.')
        }
        // Distinct operation UUIDs from two tabs can describe the same receipt.
        const marker = referenceDoc(account, command.reference)
        check(!(await tx.get(marker)).exists, 'Payment reference already recorded for this stay')
        referenceMarker = marker
      } else {
        original = (await tx.get(payments.doc(command.reverses))).data()
        const marker = account.collection('reversals').doc(command.reverses)
        check(!(await tx.get(marker)).exists, 'Payment already reversed')
        referenceMarker = marker
      }
      const entry = post(current, command, original)
      summary = entry.summary
      if (refundDecline) check(summary.totalPaidCents === 0, 'Unresolved refundable balance')
      check(request || type === 'refund' || summary.totalPaidCents > 0, 'Cannot reverse the last payment on a confirmed stay')
      // Availability reads must precede all payment writes in this transaction.
      if (command.confirmBooking) {
        const confirmed = await confirm(tx, db, snapshot, account, {...current, ...summary}, command, audit)
        summary = {...summary, ...confirmed}
      }
      if (type === 'refund') {
        let apply
        if (command.cancel) {
          check(command.cancel === 'full' ? !summary.totalPaidCents : summary.totalPaidCents > 0,
            'Check the remaining balance and refund option.')
          apply = await prepareCancellation(tx, db, snapshot, account, current, audit)
        }
        const cancelled = !!apply || refundDecline || record.status === 'cancelled'
        const refund = {amountCents:-entry.amountCents, method:command.method, date:command.refundedOn,
          reason:command.reason, previousCents:current.totalRefundedCents ?? 0}
        await schedule(tx,db,account,{...current,...summary,refund,cancelledAt:cancelled},
          record,sourceId,operationId,audit,type)
        if (apply) apply()
        else if (cancelled && !current.cancelledAt) {
          tx.update(account,{cancelledAt:record.cancelledAt ?? audit.recordedAt})
        }
      } else if (!request && current.reference) {
        await schedule(tx,db,account,{...current,...summary},record,sourceId,operationId,audit,type)
      }
      if (referenceMarker) tx.create(referenceMarker, {operationId, ...audit})
      tx.create(payments.doc(operationId), {...command, ...audit, ...entry})
      tx.update(sourceRef, {financeRevision: operationId, ...(refundDecline ? declined : {})})
      tx.update(account, {...summary, revision: operationId, updatedAt: audit.recordedAt})
    }
    // Future invoice delivery can use these immutable receipt identifiers after commit.
    return finish({accountId, ...summary, ...(type === 'payment' ? {paymentId: operationId} : {})})
  })
}
