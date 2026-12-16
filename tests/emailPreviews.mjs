import {mkdir,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {sample} from './sampleInvoice.mjs'
import {renderPdf} from '../functions/pdf.js'
import {message} from '../functions/email.js'
import {capture} from '../functions/mailTransport.js'

const folder=join(tmpdir(),'TWH-1F-previews')
await mkdir(folder,{recursive:true})
for(const stage of ['deposit','paid']) {
  const doc=sample(stage)
  doc.delivery={to:doc.customer.email,bcc:stage==='paid'?doc.business.copy:null}
  const pdf=await renderPdf(doc)
  const mail=message(doc,pdf)
  const {mime}=await capture(mail)
  const save=(file,content)=>writeFile(join(folder,file),content)
  await save(stage+'.html',mail.html)
  await save(stage+'.txt',mail.text)
  await save(stage+'.eml',mime)
  await save(mail.attachments[0].filename,pdf)
}
console.log(folder)
