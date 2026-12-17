import {app, financeRoute} from '../firebase.js'

let callable
export async function finance(command) {
  if (!financeRoute || app.options.projectId !== financeRoute.project) {
    throw new Error('Payments are unavailable in this environment.')
  }
  const {connectFunctionsEmulator, getFunctions, httpsCallable} = await import('firebase/functions')
  if (!callable) {
    const functions = getFunctions(app, financeRoute.region)
    if (financeRoute.emulatorPort) connectFunctionsEmulator(functions, '127.0.0.1', financeRoute.emulatorPort)
    callable = httpsCallable(functions, financeRoute.callable)
  }
  const response = await callable({operationId: crypto.randomUUID(), ...command})
  return response.data
}
