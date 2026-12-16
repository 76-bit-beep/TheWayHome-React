import {app, financeEnabled, ownerReview} from '../firebase.js'

let callable
export async function finance(command) {
  const hosted = ownerReview && import.meta.env.PROD
  if (!financeEnabled || app.options.projectId !== (hosted ? 'thewayhome-f20bd' : 'demo-thewayhome')) {
    throw new Error('Payments are unavailable in this environment.')
  }
  const {connectFunctionsEmulator, getFunctions, httpsCallable} = await import('firebase/functions')
  if (!callable) {
    const functions = getFunctions(app, ownerReview ? 'africa-south1' : 'us-central1')
    if (!hosted) connectFunctionsEmulator(functions, '127.0.0.1', ownerReview ? 15003 : 5002)
    callable = httpsCallable(functions, ownerReview ? 'ownerreview' : 'financialOperation')
  }
  const response = await callable({operationId: crypto.randomUUID(), ...command})
  return response.data
}
