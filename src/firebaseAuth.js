import {
  getAuth,
  connectAuthEmulator
} from 'firebase/auth'

import {app,ownerReview} from './firebase.js'

export const auth = getAuth(app)

if (import.meta.env?.DEV) {
  connectAuthEmulator(auth, ownerReview ? 'http://127.0.0.1:19098' : 'http://127.0.0.1:9099', {
    disableWarnings: true
  })
}
