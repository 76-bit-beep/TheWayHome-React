import {bindProductionMail,smtpSecret} from './productionMail.js'
import {emailAction} from './delivery.js'
import {documents,generate} from './documents.js'
import {submitRequest, changePricing} from './pricingStore.js'
import {initializeApp} from 'firebase-admin/app'
import {getFirestore} from 'firebase-admin/firestore'
import {onCall, HttpsError} from 'firebase-functions/v2/https'
import {env, versions} from 'node:process'
import {LedgerError, requireValid, validate} from './ledger.js'
import {execute} from './store.js'
import {dateBlock} from './dateBlock.js'

const projectId = 'demo-thewayhome'
let localDb, reviewDb, productionDb

function localOnly(runtime) {
  requireValid(runtime.FUNCTIONS_EMULATOR === 'true' && runtime.GCLOUD_PROJECT === projectId
    && runtime.FIRESTORE_EMULATOR_HOST === '127.0.0.1:8081',
  'Finance is restricted to local emulators', 'failed-precondition')
}

export function authorize(auth, runtime) {
  localOnly(runtime)
  administrator(auth)
}

function administrator(auth) {
  requireValid(auth?.uid, 'Authentication required', 'unauthenticated')
  // Same administrator as firestore.rules. Identity comes from callable token verification.
  requireValid(['qCMUIllRSgRmTucv7Tlqz5PJ3gl2', 'Nbzy0E5IpcaOlyX2W1deFSowOD93'].includes(auth.uid), 'Administrator required', 'permission-denied')
}

const hostedProject = 'thewayhome-f20bd'
const reviewDatabase = 'owner-review'

export function reviewProject(runtime) {
  if (runtime.FUNCTIONS_EMULATOR === 'true') {
    requireValid(runtime.GCLOUD_PROJECT === projectId && runtime.FIRESTORE_EMULATOR_HOST === '127.0.0.1:18082'
      && runtime.FIREBASE_AUTH_EMULATOR_HOST === '127.0.0.1:19098','Wrong review emulators','failed-precondition')
    return projectId
  }
  requireValid(runtime.GCLOUD_PROJECT === hostedProject && runtime.K_SERVICE === 'ownerreview'
    && !runtime.FIRESTORE_EMULATOR_HOST && !runtime.FIREBASE_AUTH_EMULATOR_HOST,
  'Wrong review runtime','failed-precondition')
  return hostedProject
}

export function productionProject(runtime, nodeVersion = versions.node) {
  requireValid(runtime.GCLOUD_PROJECT === hostedProject &&
    (runtime.GOOGLE_CLOUD_PROJECT === undefined || runtime.GOOGLE_CLOUD_PROJECT === hostedProject) &&
    runtime.K_SERVICE === 'productionfinance' && runtime.FUNCTION_TARGET === 'productionfinance' &&
    runtime.K_REVISION?.startsWith('productionfinance-') && nodeVersion.startsWith('22.') &&
    ['FUNCTIONS_EMULATOR','FIRESTORE_EMULATOR_HOST','FIREBASE_AUTH_EMULATOR_HOST',
      'FIREBASE_EMULATOR_HUB','DATASTORE_EMULATOR_HOST'].every(key => runtime[key] === undefined),
  'Wrong production runtime','failed-precondition')
  requireValid(runtime.TWH_PRODUCTION_FINANCE_ENABLED === 'true',
    'Production finance disabled','failed-precondition')
  return hostedProject
}

export function productionDatabase(app, db) {
  requireValid(app.options.projectId === hostedProject && db.projectId === hostedProject &&
    db.databaseId === '(default)', 'Unexpected production database','failed-precondition')
  return db
}

export function productionAccess(auth, data) {
  requireValid(['project','projectId','database','databaseId','environment','serviceAccount',
    'TWH_PRODUCTION_FINANCE_ENABLED'].every(key => !Object.hasOwn(data,key)), 'Unexpected routing options')
  if (data.type === 'request') return
  administrator(auth)
  requireValid(auth.token?.firebase?.sign_in_provider === 'password' && auth.token.aud === hostedProject &&
    auth.token.iss === 'https://securetoken.google.com/' + hostedProject && auth.token.sub === auth.uid,
  'Production administrator login required','permission-denied')
}

export const productionfinance = onCall({
  secrets:[smtpSecret],
  region:'africa-south1', serviceAccount:'twh-production-finance@thewayhome-f20bd.iam.gserviceaccount.com',
  minInstances:0, maxInstances:2, concurrency:4, cpu:1, memory:'512MiB', timeoutSeconds:60,
  cors:['https://www.thewayhome.co.za','https://thewayhome.co.za',
    'https://thewayhome-f20bd.web.app','https://thewayhome-f20bd.firebaseapp.com']
}, request => handle(request,'production'))

export const financialOperation = onCall(request => handle(request,'local'))

// Only this export is selected by the review deployment. No client chooses a database.
export const ownerreview = onCall({
  region:'africa-south1', serviceAccount:'twh-owner-review@thewayhome-f20bd.iam.gserviceaccount.com',
  minInstances:0, maxInstances:2, concurrency:4, cpu:1, memory:'512MiB', timeoutSeconds:60,
  cors:['https://thewayhome-f20bd-review.web.app','https://thewayhome-f20bd-review.firebaseapp.com',
    ...(env.FUNCTIONS_EMULATOR === 'true' ? ['http://127.0.0.1:5191'] : [])]
}, request => handle(request,'review'))

async function handle({auth,data}, mode) {
  try {
    let database
    if (mode === 'production') {
      const projectId = productionProject(env)
      if (data?.type === 'request' && env.TWH_PUBLIC_BOOKINGS_HELD === 'true') {
        throw new LedgerError('failed-precondition','Booking requests are temporarily paused.')
      }
      requireValid(typeof data?.type === 'string','Expected operation')
      productionAccess(auth,data)
      if (!productionDb) {
        const app = initializeApp({projectId},'production')
        productionDb = productionDatabase(app,getFirestore(app,'(default)'))
        bindProductionMail(productionDb,env)
      }
      database = productionDb
    } else if (mode === 'review') {
      const projectId = reviewProject(env)
      reviewDb ??= getFirestore(initializeApp({projectId},'review'),reviewDatabase)
      requireValid(reviewDb.databaseId === reviewDatabase,'Unexpected database','failed-precondition')
      database = reviewDb
    } else {
      localOnly(env)
      localDb ??= getFirestore(initializeApp({projectId}))
      database = localDb
    }
    requireValid(typeof data?.type === 'string','Expected operation')
    if (data.type === 'request') return await submitRequest(database, data)
    administrator(auth)
    if (mode === 'review') {
      requireValid(auth.token?.firebase?.sign_in_provider === 'password' && auth.token.aud === reviewProject(env),
        'Owner password login required','permission-denied')
    }
    if (data.type==='dateBlock') return await dateBlock(database,data,auth.uid)
    if (['retryEmail','resendEmail'].includes(data.type)) return await emailAction(database,data,auth.uid)
    if (['readVat','vat','standard','period','removePeriod'].includes(data.type)) {
      return await changePricing(database, data, auth.uid)
    }
    if (['business','saveBusiness','invoices','getPdf','retryPdf'].includes(data.type)) {
      return await documents(database,data,auth.uid)
    }
    validate(data)
    const result = await execute(database, data, auth.uid)
    if ((data.type === 'manual' && result.bookingId) ||
      ['confirm','payment','refund','reversal','configure','editBooking'].includes(data.type)) {
      // The ledger commit is final. A failed or interrupted job remains recoverable.
      try { await generate(database,data.operationId) } catch { /* Retry from Invoices */ }
    }
    return result
  } catch (error) {
    if (error instanceof LedgerError) throw new HttpsError(error.code, error.message)
    throw error
  }
}
