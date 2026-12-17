import {defineJsonSecret} from 'firebase-functions/params'
import nodemailer from 'nodemailer'
import {mailbox,sender} from './email.js'
import {smtpOptions,smtpAdapter} from './mailTransport.js'
import {requireValid} from './ledger.js'

export const smtpSecret = defineJsonSecret('TWH_SMTP')
const bindings = new WeakMap()

export function productionStore(db) {
  return db.projectId === 'thewayhome-f20bd' && db.databaseId === '(default)'
}

// Called only after the production callable validates its runtime and database.
export function bindProductionMail(db,runtime,create) {
  requireValid(productionStore(db),'Invalid delivery database')
  bindings.delete(db)
  const mode = runtime.TWH_EMAIL_MODE
  if (!['test-recipient','live'].includes(mode)) return
  try {
    const config = smtpSecret.value()
    const transport = smtpDelivery(config,mode,create)
    bindings.set(db,{mode,revision:runtime.K_REVISION,transport,
      recipient:mode === 'test-recipient' ? config.TEST_RECIPIENT : null})
  } catch {
    // Invalid or absent credentials keep all new events held.
    bindings.delete(db)
  }
}

export function productionPolicy(db) {
  return bindings.get(db) ?? {mode:'held'}
}

export function eligible(row,policy,now=Date.now()) {
  const age = now - row.createdAt?.toMillis()
  return ['live','test-recipient'].includes(policy.mode) && row.mode === policy.mode &&
    !!policy.revision && row.release === policy.revision && age >= -5000 && age < 600000 &&
    (policy.mode !== 'test-recipient' || row.to === policy.recipient)
}

export function smtpDelivery(config,mode,create=options=>nodemailer.createTransport(options)) {
  requireValid(['live','test-recipient'].includes(mode) && config.SMTP_FROM === sender.address &&
    config.SENDER_VERIFIED === true && (mode !== 'test-recipient' || mailbox(config.TEST_RECIPIENT)),
  'Delivery is not configured')
  const options = smtpOptions(config)
  return async mail => {
    const outgoing = {...mail}
    if (mode === 'test-recipient') {
      outgoing.to = config.TEST_RECIPIENT
      outgoing.subject = '[TEST] ' + mail.subject
      delete outgoing.bcc
      delete outgoing.cc
      delete outgoing.envelope
    }
    const client = create({...options,connectionTimeout:8000,greetingTimeout:8000,socketTimeout:15000})
    return smtpAdapter(config,client)(outgoing)
  }
}
