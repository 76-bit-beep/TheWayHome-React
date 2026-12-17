import {defaultDepositBps} from './deposit.js'
import {requireValid} from './ledger.js'

export const defaults = {
  name:'The Way Home', address:'No. 1 Ibis Street, Vredenburg, 7380, South Africa',
  email:'info@thewayhome.co.za', phone:'+27 22 713 3134', mobile:'+27 72 375 6637',
  website:'https://thewayhome.co.za/', bank:'', holder:'', number:'', accountType:'', branch:'', instructions:'',
  depositBps:defaultDepositBps, days:7, prefix:'TWH', copy:'info@thewayhome.co.za'
}

export const today = (now = Date.now()) => new Date(now + 7200000).toISOString().slice(0,10)
export function deadline(checkIn, days, day = today()) {
  if (!Number.isFinite(Date.parse(checkIn))) return null
  const due = new Date(Date.parse(checkIn) - days * 86400000).toISOString().slice(0,10)
  return due < day ? day : due
}
export const overdue = (due, balance, day = today()) => !!due && due < day && balance > 0

const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const text = s => typeof s === 'string' && s.length <= 254 && Array.from(s).every(ch=>ch.charCodeAt(0)>=32)
export function validateSettings(s) {
  requireValid(s && Object.keys(s).length === Object.keys(defaults).length &&
    Object.keys(defaults).every(k => typeof defaults[k] === 'number' || text(s[k])), 'Invalid business fields')
  requireValid(s.name.trim() && s.address.trim() && email.test(s.email) && email.test(s.copy)
    && [s.phone,s.mobile].every(v => /^\+?[\d ()-]{7,30}$/.test(v) && v.replace(/\D/g,'').length >= 7)
    && /^https:\/\/[\w.-]+\.[a-z]{2,}(\/\S*)?$/i.test(s.website), 'Check business contact information')
  const bank = [s.bank,s.holder,s.number,s.accountType,s.branch]
  requireValid(bank.every(v => !v) || (s.bank.trim() && /^\d{5,24}$/.test(s.number)
    && (!s.branch || /^\d{6}$/.test(s.branch))), 'Enter a bank and numeric account number or clear all banking fields. Optional branch code must be six digits.')
  requireValid(Number.isInteger(s.depositBps) && s.depositBps >= 1 && s.depositBps <= 10000 &&
    Number.isInteger(s.days) && s.days >= 0 && s.days <= 365 && /^[A-Z][A-Z0-9]{0,11}$/.test(s.prefix),
  'Check deposit percentage, deadline days and uppercase invoice prefix')
}
export function validateBilling(b) {
  requireValid(b && Object.keys(b).length === 4 && [b.name,b.email,b.address,b.vat].every(text)
    && b.name.trim() && (!b.email || email.test(b.email)) && (!b.vat || /^4\d{9}$/.test(b.vat)),
  'Check customer name, email and VAT number')
}
export function businessValues(values) {
  return values ? {instructions:'',...values} : defaults
}
export async function settings(tx, db) {
  return businessValues((await tx.get(db.doc('privateBusiness/settings'))).data()?.values)
}
export async function preferences(tx, db, checkIn) {
  const {days,depositBps} = await settings(tx,db)
  const registration = (await tx.get(db.doc('privateBusiness/vat'))).data()?.registration || ''
  return {deadline:deadline(checkIn,days),depositBps,registration}
}
