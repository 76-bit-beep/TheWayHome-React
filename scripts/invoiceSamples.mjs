import {mkdir,writeFile} from 'node:fs/promises'
import {renderPdf} from '../functions/pdf.js'
import {terms} from '../functions/pricing.js'
import {defaults} from '../functions/business.js'
import {summarize} from '../functions/ledger.js'

const dir=new URL('../invoice-review.local/',import.meta.url)
await mkdir(dir,{recursive:true})
const history=[
  {id:'deposit',type:'payment',receivedOn:'2026-12-01',amountCents:200000,depositChange:200000,method:'EFT'},
  {id:'extra',type:'payment',receivedOn:'2026-12-03',amountCents:100000,method:'Card'},
  {id:'balance',type:'payment',receivedOn:'2026-12-04',settled:true,amountCents:100000,method:'EFT'},
  {id:'return',type:'refund',refundedOn:'2026-12-05',amountCents:-50000,method:'EFT'}
]
for(const [file,stage,count,vat] of [
  ['01-deposit','deposit',1],['02-partial-payment','statement',2],
  ['03-paid-in-full','paid',3],['04-partial-refund','correction',4],['05-fictional-vat','paid',3,true]
]) {
  const agreement=terms(4000,{enabled:!!vat,method:'inclusive',bps:1500})
  const transactions=history.slice(0,count)
  const paid=transactions.reduce((sum,item)=>sum+item.amountCents,0)
  const customer={name:'Alex Sample',email:'alex@example.test',phone:'000 000 0000'}
  const bytes=await renderPdf({
    sample:true,stage,event:count===4?'refund':'payment',business:defaults,customer,guest:customer,
    bookingId:vat?'DEMO-002':'DEMO-001',reference:vat?'SAMPLE-2026-0002':'SAMPLE-2026-0001',
    issued:transactions.at(-1).receivedOn ?? transactions.at(-1).refundedOn,version:count,
    checkIn:'2026-12-22',checkOut:'2026-12-26',guests:2,deadline:'2026-12-15',
    agreement,registration:vat?'TEST ONLY - FICTIONAL VAT-001':'',quotedTotalCents:440000,
    requiredDepositCents:200000,totalRefundedCents:count===4?50000:0,
    ...summarize(400000,paid,200000),history:transactions
  })
  await writeFile(new URL(file+'.pdf',dir),bytes)
}
