import {app, localFinance} from '../firebase.js'

let callable
export async function finance(command) {
  if (!localFinance || app.options.projectId !== 'demo-thewayhome') {
    throw new Error('Payments are available only in the local finance emulator.')
  }
  const {connectFunctionsEmulator, getFunctions, httpsCallable} = await import('firebase/functions')
  if (!callable) {
    const functions = getFunctions(app)
    connectFunctionsEmulator(functions, '127.0.0.1', 5002)
    callable = httpsCallable(functions, 'financialOperation')
  }
  const response = await callable({operationId: crypto.randomUUID(), ...command})
  return response.data
}
