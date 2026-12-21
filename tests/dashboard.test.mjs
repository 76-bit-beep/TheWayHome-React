import test from 'node:test'
import assert from 'node:assert/strict'
import {businessOverview, accountKey, awaitingPayment} from '../src/utils/businessOverview.js'
import {manualAmounts} from '../src/utils/manualBooking.js'
import {terms, defaultVat} from '../functions/pricing.js'

const stay = (id, checkIn, checkOut, status='confirmed') => ({id, checkIn, checkOut, status, accountId:id})
const arrival = stay('a','2028-01-30','2028-02-03')
const departure = stay('d','2028-02-03','2028-02-04')
const cancelled = stay('c','2028-02-04','2028-02-08','cancelled')
const request = stay('p','2028-02-01','2028-02-15','pending')
const records = [cancelled,departure,arrival]
const pending = [request]
const entry = (id,type,amountCents,fields) => ({id,type,amountCents,date:'2028-01-31T22:10:00Z',...fields})
const view = (outstandingCents, history=[]) => ({data:{outstandingCents,history,
  paymentStatus:outstandingCents ? 'partially_paid' : 'paid',
  totalPaidCents:history.reduce((sum,e)=>sum+e.amountCents,0)}})
const balances = {
  [accountKey(arrival)]:view(9000,[
    entry('a','payment',8000,{receivedOn:'2028-01-31'}),
    entry('b','payment',2000,{receivedOn:'2028-02-01'}),
    entry('r','reversal',-2000,{reverses:'b'})
  ]),
  [accountKey(departure)]:view(3000,[entry('s','payment',4000,{receivedOn:'2028-02-01'})]),
  [accountKey(cancelled)]:view(6000,[entry('i','payment',3000,{receivedOn:'2028-01-20'}),
    entry('f','refund',-1000,{refundedOn:'2028-02-02'})]),
  [accountKey(request)]:view(1000,[entry('k','payment',1000,{receivedOn:'2028-02-02'})])
}
const overview = (offset, accounts=balances) => businessOverview(records,pending,accounts,'2028-02-01',offset)

test('Separate monthly stays from cash flow and count only distinct occupied nights',()=>{
  const jan=overview(-1), feb=overview(0), mar=overview(1)
  assert.deepEqual([jan.confirmed,jan.nights,jan.available,jan.pending,jan.received,jan.outstanding],[1,2,29,0,11000,9000])
  assert.deepEqual([feb.confirmed,feb.nights,feb.available,feb.pending,feb.received,feb.outstanding],[2,3,26,1,4000,12000])
  assert.equal(feb.occupancy,10.3)
  assert.equal(feb.tonight,arrival)
  assert.equal(feb.upcoming,departure)
  assert.deepEqual([mar.confirmed,mar.nights,mar.available,mar.pending,mar.received,mar.outstanding],[0,0,31,0,0,0])
  const overlap=businessOverview([...records,{...arrival,id:'copy'}],pending,balances,'2028-02-03',0)
  assert.equal(overlap.nights,3)
  assert.equal(overlap.received,4000)
  assert.equal(overlap.tonight,departure)
  assert.equal(overlap.upcoming,undefined)
})

test('Unverified amounts and undated receipts stay unavailable',()=>{
  assert.equal(overview(0,{}).received,null)
  assert.equal(overview(0,{}).outstanding,null)
  assert.equal(overview(0,{...balances,bookingsa:view(1000,[entry('x','opening',5000,{historical:true})])}).received,null)
  assert.equal(overview(0,{...balances,bookingsa:view(1000,[entry('x','payment',5000,{})])}).received,null)
  assert.equal(awaitingPayment({...arrival, financeRevision:'new'},balances),undefined)
  assert.equal(awaitingPayment(arrival,balances),true)
  assert.equal(awaitingPayment(arrival,{bookingsa:{data:{paymentStatus:'unknown'}}}),null)
})

test('Manual prices preserve VAT, integer cents, rounding and payment eligibility',()=>{
  const calculate=(price,paid)=>manualAmounts(terms(2400),price,paid,5000)
  const half=calculate('1600.00','800.00')
  assert.deepEqual([half.percent,half.required,half.outstanding],[50,80000,80000])
  assert.equal(calculate('1600','533.33').percent,33.3)
  assert.equal(calculate('1600','533.33').outstanding,106667)
  assert.equal(calculate('1600','1600').outstanding,0)
  assert.equal(calculate('1600','0').outstanding,160000)
  assert.equal(calculate('0','0').percent,0)
  const custom = manualAmounts(terms(800),'800','200',3750)
  assert.deepEqual([custom.required,custom.received,custom.outstanding,custom.percent],[30000,20000,60000,25])
  for(const entry of [['0','1'],['1','-1'],['2','2.01'],['1','0.001'],['0.50','0'],['','0']]) {
    assert.ok(calculate(...entry).error)
  }
  const vat=terms(401,{...defaultVat,enabled:true})
  const agreed=manualAmounts(vat,'461.15','230.58',5000)
  assert.equal(agreed.base,401)
  assert.equal(agreed.required,23058)
  assert.equal(agreed.outstanding,23057)
  assert.ok(manualAmounts(vat,'461.16','0',5000).error)
})
