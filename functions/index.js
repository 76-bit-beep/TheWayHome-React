import {initializeApp} from 'firebase-admin/app'
import {getFirestore} from 'firebase-admin/firestore'
import {onCall, HttpsError} from 'firebase-functions/v2/https'
import {env} from 'node:process'
import {LedgerError, requireValid, validate} from './ledger.js'
import {execute} from './store.js'

const projectId = 'demo-thewayhome'
let database

export function authorize(auth, runtime) {
  requireValid(runtime.FUNCTIONS_EMULATOR === 'true' && runtime.GCLOUD_PROJECT === projectId
    && runtime.FIRESTORE_EMULATOR_HOST === '127.0.0.1:8081',
  'Finance is restricted to local emulators', 'failed-precondition')
  requireValid(auth?.uid, 'Authentication required', 'unauthenticated')
  // Same administrator as firestore.rules. Identity comes from callable token verification.
  requireValid(auth.uid === 'qCMUIllRSgRmTucv7Tlqz5PJ3gl2', 'Administrator required', 'permission-denied')
}

export const financialOperation = onCall(async ({auth, data}) => {
  try {
    authorize(auth, env)
    validate(data)
    database ??= getFirestore(initializeApp({projectId}))
    return await execute(database, data, auth.uid)
  } catch (error) {
    if (error instanceof LedgerError) throw new HttpsError(error.code, error.message)
    throw error
  }
})
