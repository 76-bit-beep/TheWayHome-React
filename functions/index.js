import {submitRequest, changePricing} from './pricingStore.js'
import {initializeApp} from 'firebase-admin/app'
import {getFirestore} from 'firebase-admin/firestore'
import {onCall, HttpsError} from 'firebase-functions/v2/https'
import {env} from 'node:process'
import {LedgerError, requireValid, validate} from './ledger.js'
import {execute} from './store.js'

const projectId = 'demo-thewayhome'
let database

function localOnly(runtime) {
  requireValid(runtime.FUNCTIONS_EMULATOR === 'true' && runtime.GCLOUD_PROJECT === projectId
    && runtime.FIRESTORE_EMULATOR_HOST === '127.0.0.1:8081',
  'Finance is restricted to local emulators', 'failed-precondition')
}

export function authorize(auth, runtime) {
  localOnly(runtime)
  requireValid(auth?.uid, 'Authentication required', 'unauthenticated')
  // Same administrator as firestore.rules. Identity comes from callable token verification.
  requireValid(auth.uid === 'qCMUIllRSgRmTucv7Tlqz5PJ3gl2', 'Administrator required', 'permission-denied')
}

export const financialOperation = onCall(async ({auth, data}) => {
  try {
    localOnly(env)
    database ??= getFirestore(initializeApp({projectId}))
    if (data.type === 'request') return await submitRequest(database, data)
    authorize(auth, env)
    if (['readVat','vat','standard','period','removePeriod'].includes(data.type)) {
      return await changePricing(database, data, auth.uid)
    }
    validate(data)
    return await execute(database, data, auth.uid)
  } catch (error) {
    if (error instanceof LedgerError) throw new HttpsError(error.code, error.message)
    throw error
  }
})
