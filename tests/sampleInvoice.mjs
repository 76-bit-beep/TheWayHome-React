import {terms} from '../functions/pricing.js'
import {defaults} from '../functions/business.js'
export function sample(stage,method='exclusive') {
  const agreement=terms(2400,{enabled:!!method,method:method || 'exclusive',bps:1500})
  const {grossCents,requiredDepositCents}=agreement
  const paid=stage==='paid'
  const history=[{receivedOn:'2026-12-01',method:'EFT',reference:'Sample deposit',depositChange:requiredDepositCents,amountCents:requiredDepositCents}]
  if(paid) history.push({receivedOn:'2026-12-03',method:'EFT',reference:'Sample balance',settled:true,amountCents:grossCents-requiredDepositCents})
  return {business:defaults,customer:{name:'Sample Guest',email:'guest@example.test',address:'Example Street, Cape Town'},
    reference:'TWH-2026-0001',issued:paid?'2026-12-03':'2026-12-01',version:paid?2:1,stage,agreement,
    checkIn:'2026-12-22',checkOut:'2026-12-25',guests:2,deadline:'2026-12-15',history,
    agreedTotalCents:grossCents,requiredDepositCents,totalRefundedCents:0,
    totalPaidCents:paid?grossCents:requiredDepositCents,outstandingCents:paid?0:grossCents-requiredDepositCents}
}
