import {FieldValue} from 'firebase-admin/firestore'
import {isDeepStrictEqual} from 'node:util'
import {agreedCents, post, requireValid, summarize} from './ledger.js'

function check(condition, message) {
  requireValid(condition, message, 'failed-precondition')
}

// One immutable command receipt per UUID, including the original response for retries.
export function execute(db, command, actorUid) {
  const {source, sourceId, operationId, type} = command
  const account = db.collection('bookingAccounts').doc(source + '_' + sourceId)
  const receipt = db.collection('financialOperations').doc(operationId)
  const audit = {actorUid, recordedAt: FieldValue.serverTimestamp()}
  return db.runTransaction(async tx => {
    const previous = (await tx.get(receipt)).data()
    if (previous) {
      requireValid(previous.actorUid === actorUid && isDeepStrictEqual(previous.command, command),
        'Operation ID already used', 'already-exists')
      return previous.result
    }

    const snapshot = await tx.get(db.collection(source).doc(sourceId))
    const record = snapshot.data()
    const current = (await tx.get(account)).data()
    const pending = source === 'bookingRequests'
    // Request-originated bookings must eventually link to the original account in Phase 1B.
    check(pending ? record?.status === 'pending' && !record.bookingId
      : record?.status === 'confirmed' && record.source === 'manual' && record.currency === 'ZAR',
    'Ineligible source or missing agreed price')

    let summary
    if (type === 'open') {
      check(!current, 'Account already exists')
      check(pending || record.agreedTotal === command.agreedTotal, 'Agreed price mismatch')
      summary = summarize(agreedCents(command.agreedTotal), 0, 0)
      tx.create(account, {
        requestId: pending ? sourceId : null, bookingId: pending ? null : sourceId,
        sourceCreatedAt: snapshot.createTime,
        currency: 'ZAR', ...summary, createdBy: actorUid, createdAt: audit.recordedAt
      })
    } else {
      // A deleted request ID could be reused by a different customer.
      check(current?.sourceCreatedAt?.isEqual(snapshot.createTime), 'Source has changed')
      check((pending ? current.requestId === sourceId && !current.bookingId
        : current.bookingId === sourceId && current.agreedTotalCents === agreedCents(record.agreedTotal)),
      'Missing or mismatched account')
      const payments = account.collection('payments')
      let original
      if (type === 'reversal') {
        original = (await tx.get(payments.doc(command.reverses))).data()
        const marker = account.collection('reversals').doc(command.reverses)
        check(!(await tx.get(marker)).exists, 'Payment already reversed')
        tx.create(marker, {operationId, ...audit})
      }
      const entry = post(current, command, original)
      summary = entry.summary
      tx.create(payments.doc(operationId), {...command, ...audit, ...entry})
      tx.update(account, {...summary, updatedAt: audit.recordedAt})
    }
    const result = {accountId: account.id, ...summary}
    tx.create(receipt, {command, result, ...audit})
    return result
  })
}
