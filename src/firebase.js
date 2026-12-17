
import {financeTarget} from './utils/financeTarget.js'
import {initializeApp} from 'firebase/app'
import {
  getFirestore,
  connectFirestoreEmulator
} from 'firebase/firestore'

const firebaseConfig = {
  apiKey: 'AIzaSyCv5XkOmgU4JVFFqKrvNcv1-JEV-3AUoFY',
  authDomain: 'thewayhome-f20bd.firebaseapp.com',
  projectId: 'thewayhome-f20bd',
  storageBucket: 'thewayhome-f20bd.firebasestorage.app',
  messagingSenderId: '516958158491',
  appId: '1:516958158491:web:7b611bae84e6654dd4d03e'
}

export const ownerReview = import.meta.env?.MODE === 'owner-review'
export const financeRoute = financeTarget(import.meta.env)
export const financeEnabled = Boolean(financeRoute)
export const productionFinance = financeRoute?.callable === 'productionfinance'
const emulateFinance = import.meta.env?.DEV && financeEnabled

const isNodeTest =
  typeof window === 'undefined' &&
  typeof process !== 'undefined' &&
  globalThis.process.env.THEWAYHOME_TEST === '1'

if (typeof window === 'undefined' && !isNodeTest) {
  throw new Error('Firebase initialization outside browser requires test mode')
}

// Legacy direct mutations are exclusively for standard local development and tests.
export function requireLocalWrites() {
  if (!isNodeTest && (!import.meta.env?.DEV || financeEnabled)) {
    throw new Error('Booking changes are unavailable. Please refresh and try again later.')
  }
}

export const app = initializeApp(
  isNodeTest || emulateFinance
    ? {
        projectId: 'demo-thewayhome',
        apiKey: 'test-api-key',
        appId: 'test-app-id'
      }
    : firebaseConfig
)

export const db = ownerReview ? getFirestore(app, 'owner-review') : getFirestore(app)

// Connect to local Firebase emulators during Vite development.
// Production builds continue using the real Firebase services.
if (isNodeTest || emulateFinance) {
  connectFirestoreEmulator(db, '127.0.0.1', ownerReview ? 18082 : 8081)
} else if (import.meta.env?.DEV) {
  connectFirestoreEmulator(db, '127.0.0.1', 8080)

  console.info('Firebase LOCAL EMULATORS connected')
}
