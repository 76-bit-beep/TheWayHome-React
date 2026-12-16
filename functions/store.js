import {terms} from './pricing.js'
import {authoritativeQuote} from './pricingStore.js'
import {defaultDepositBps, requirement, remainingDeposit} from './deposit.js'
import {createHash} from 'node:crypto'
import {confirm, cancel, manualRequest} from './reservations.js'
import {FieldValue} from 'firebase-admin/firestore'
import {isDeepStrictEqual} from 'node:util'
import {cents, agreedCents, post, requireValid, summarize} from './ledger.js'

function check(condition, message) {
  requireValid(condition, message, 'failed-precondition')
}

function validatedDeposit(total, command) {
  const next = requirement(total, command.unit, command.value)
  check(next, 'Enter a percentage from 0 to 100 or an amount within the agreed price')
  const zeroApproved = total > 0 && next.requiredDepositCents === 0
  check(command.zeroApproved === zeroApproved, 'Explicit zero-deposit approval required')
  check(!zeroApproved || command.reason.trim(), 'An audit reason is required')
  return {...next, zeroApproved}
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
      const deposit = validatedDeposit(total, command)
      tx.create(sourceRef, {...manualRequest(command, audit.recordedAt),
        quotation:original, quotedTotal:original.grossCents / 100, agreedTotal:total / 100, accountId, financeRevision: operationId})
      tx.create(db.collection('bookingAccounts').doc(accountId), {
        requestId: sourceId, bookingId: null, manualCreation: true, sourceCreatedAt: audit.recordedAt, currency: 'ZAR',
        ...summarize(total, 0, 0), ...deposit, agreement:{...agreement,...deposit}, depositUnit:command.unit, revision: operationId,
        createdBy: actorUid, createdAt: audit.recordedAt
      })
      return finish({requestId: sourceId})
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
    if (type === 'inspect' || type === 'overview') {
      if (!current) return {paymentStatus: request ? 'unpaid' : 'unknown', history: []}
      const view = {
        ...summarize(current.agreedTotalCents, current.totalPaidCents, current.depositCents),
        requiredDepositCents: current.requiredDepositCents ?? null,
        depositBps: current.depositBps ?? null, zeroApproved: current.zeroApproved === true,
        agreement: current.agreement ?? null,
        revision: current.revision ?? null
      }
      if (type === 'overview') return view
      const history = (await tx.get(payments.orderBy('recordedAt'))).docs.map(doc => {
        const {amountCents, reference, receivedOn, method, reason, recordedAt} = doc.data()
        const {reverses, depositChange, summary} = doc.data()
        return {id: doc.id, reverses: reverses ?? null, depositChange: depositChange ?? 0,
          settled: summary?.outstandingCents === 0, amountCents, reference, receivedOn, method, reason, date: recordedAt.toDate().toISOString()}
      })
      return {...view, history}
    }
    if (type === 'cancel') {
      check(!request, 'Select a confirmed reservation')
      return finish(await cancel(tx, db, snapshot, account, current, audit))
    }
    check(request ? record.status === 'pending' && !record.bookingId
      : record.status === 'confirmed' && record.currency === 'ZAR', 'Reservation no longer active')
    if (type === 'decline') {
      check(request && !current?.totalPaidCents, 'Resolve recorded payments before declining')
      tx.update(sourceRef, {status: 'declined', declinedAt: audit.recordedAt, declinedBy: actorUid})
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
      check(request || (record.source === 'manual' && record.agreedTotal === command.agreedTotal),
        'Agreed price mismatch')
      const original = request && record.quotation
      const agreement = original ? terms(command.agreedTotal, original, original.version, command.method) : null
      check(original ? !!agreement : command.method === undefined, 'Invalid VAT terms')
      summary = summarize(agreement?.grossCents ?? agreedCents(command.agreedTotal), 0, 0)
      tx.create(account, {
        requestId: request ? sourceId : null, bookingId: request ? null : sourceId,
        sourceCreatedAt: snapshot.createTime, currency: 'ZAR', ...summary,
        ...(agreement ? {agreement, depositUnit:'percentage', zeroApproved:false} : {}),
        ...requirement(summary.agreedTotalCents, 'percentage', command.agreedTotal ? defaultDepositBps : 0),
        revision: operationId, createdBy: actorUid, createdAt: audit.recordedAt
      })
      tx.update(sourceRef, {accountId, agreedTotal: summary.agreedTotalCents / 100, financeRevision: operationId})
    } else {
      check(current, 'Missing account')
      let original, referenceMarker
      if (type === 'payment') {
        if (command.shortcut) {
          const due = command.shortcut === 'full' ? current.outstandingCents : remainingDeposit(current)
          check(due === cents(command.amount), 'Amount changed. Refresh before recording payment.')
        }
        // Distinct operation UUIDs from two tabs can describe the same receipt.
        const key = createHash('sha256').update(command.reference.trim().toLowerCase()).digest('hex')
        const marker = account.collection('references').doc(key)
        check(!(await tx.get(marker)).exists, 'Payment reference already recorded for this stay')
        referenceMarker = marker
      } else {
        original = (await tx.get(payments.doc(command.reverses))).data()
        const marker = account.collection('reversals').doc(command.reverses)
        check(!(await tx.get(marker)).exists, 'Payment already reversed')
        tx.create(marker, {operationId, ...audit})
      }
      const entry = post(current, command, original)
      summary = entry.summary
      check(request || summary.totalPaidCents > 0, 'Cannot reverse the last payment on a confirmed stay')
      // Availability reads must precede all payment writes in this transaction.
      if (command.confirmBooking) {
        const confirmed = await confirm(tx, db, snapshot, account, {...current, ...summary}, command, audit)
        summary = {...summary, ...confirmed}
      }
      if (referenceMarker) tx.create(referenceMarker, {operationId, ...audit})
      tx.create(payments.doc(operationId), {...command, ...audit, ...entry})
      tx.update(sourceRef, {financeRevision: operationId})
      tx.update(account, {...summary, revision: operationId, updatedAt: audit.recordedAt})
    }
    // Future invoice delivery can use these immutable receipt identifiers after commit.
    return finish({accountId, ...summary, ...(type === 'payment' ? {paymentId: operationId} : {})})
  })
}
