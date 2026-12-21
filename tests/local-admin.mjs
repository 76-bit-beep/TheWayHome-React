import {initializeApp} from 'firebase-admin/app'
import {getAuth} from 'firebase-admin/auth'
import {randomUUID} from 'node:crypto'
import process from 'node:process'

// Create a disposable login on loopback only. No production credentials are needed.
process.env.FIREBASE_AUTH_EMULATOR_HOST = process.argv.includes('--review') ? '127.0.0.1:19098' : '127.0.0.1:9099'
const auth = getAuth(initializeApp({projectId: 'demo-thewayhome'}))
const uid = 'qCMUIllRSgRmTucv7Tlqz5PJ3gl2'
const email = 'admin@example.test'
const password = randomUUID()
try {
  await auth.createUser({uid, email, password})
  console.log('Local emulator administrator', email, password)
} catch (error) {
  if (error.code !== 'auth/uid-already-exists') throw error
  console.log('Local administrator already exists. Use the existing emulator login.')
}
