import nodemailer from 'nodemailer'
import {mailbox,sender} from './email.js'
import {requireValid} from './ledger.js'

const safe = {disableFileAccess:true,disableUrlAccess:true}
export async function capture(mail) {
  // Stream transport only serializes MIME in memory. No sockets or DNS.
  const stream=nodemailer.createTransport({...safe,streamTransport:true,buffer:true,newline:'windows'})
  const result=await stream.sendMail(mail)
  return {state:'captured',mime:result.message}
}

// Resolve only in a future approved backend worker, using a secret manager.
export function smtpOptions(config) {
  const {SMTP_HOST:host,SMTP_PORT:port,SMTP_TLS:tls,SMTP_USER:user,SMTP_SECRET:pass,
    SMTP_FROM:from,SMTP_REPLY_TO:replyTo}=config
  requireValid(typeof host==='string' && mailbox('smtp@'+host) && typeof port==='string'
    && /^\d{1,5}$/.test(port) && Number(port)>0 && Number(port)<=65535
    && ['implicit','starttls'].includes(tls) && typeof user==='string' && user.trim() && !/[\r\n]/.test(user)
    && typeof pass==='string' && pass.length && mailbox(from) && mailbox(replyTo),'Invalid SMTP configuration')
  return {...safe,host,port:Number(port),secure:tls==='implicit',requireTLS:true,
    tls:{rejectUnauthorized:true,minVersion:'TLSv1.2'},auth:{user,pass},logger:false,debug:false}
}

// No live SMTP client is constructed in this build. The adapter takes an injected
// sendMail implementation so all failure paths can be exercised offline.
export function smtpAdapter(config,client) {
  smtpOptions(config)
  return async mail=>{
    try {
      const result=await client.sendMail({...mail,from:{...sender,address:config.SMTP_FROM},replyTo:config.SMTP_REPLY_TO})
      const recipients=[mail.to,mail.bcc].filter(Boolean)
      if(recipients.every(address=>result.accepted?.includes(address))) return {state:'accepted'}
      return {state:result.accepted?.length?'uncertain':'failed'}
    } catch(error) {
      // A timeout after DATA may mean the server already accepted the message.
      const definite=error.code==='EAUTH' || error.command==='CONN' ||
        (error.responseCode>=400 && error.responseCode<600)
      return {state:definite?'failed':'uncertain'}
    }
  }
}
