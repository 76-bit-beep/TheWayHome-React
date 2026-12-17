import test from 'node:test'
import assert from 'node:assert/strict'
import {productionfinance, productionAccess, productionDatabase, productionProject,
  authorize, reviewProject} from '../functions/index.js'

const projectId = 'thewayhome-f20bd'
const runtime = {
  GCLOUD_PROJECT:projectId, K_SERVICE:'productionfinance', FUNCTION_TARGET:'productionfinance',
  K_REVISION:'productionfinance-00001-abc', TWH_PRODUCTION_FINANCE_ENABLED:'true'
}
const owners = ['qCMUIllRSgRmTucv7Tlqz5PJ3gl2','Nbzy0E5IpcaOlyX2W1deFSowOD93']
const login = uid => ({uid,token:{sub:uid,aud:projectId,iss:'https://securetoken.google.com/'+projectId,
  firebase:{sign_in_provider:'password'}}})
const check = overrides => productionProject({...runtime,...overrides},'22.24.0')

test('Production requires a dedicated hosted Node 22 service and rejects mixed runtimes',()=>{
  assert.equal(check({}),projectId)
  for (const key of Object.keys(runtime)) assert.throws(()=>check({[key]:undefined}))
  for (const key of ['GCLOUD_PROJECT','GOOGLE_CLOUD_PROJECT','K_SERVICE','FUNCTION_TARGET','K_REVISION',
    'FUNCTIONS_EMULATOR','FIRESTORE_EMULATOR_HOST','FIREBASE_AUTH_EMULATOR_HOST',
    'FIREBASE_EMULATOR_HUB','DATASTORE_EMULATOR_HOST']) {
    assert.throws(()=>check({[key]:'ownerreview'}),{code:'failed-precondition'})
  }
  assert.throws(()=>productionProject(runtime,'26.13.0'))
  assert.throws(()=>reviewProject(runtime))
  assert.throws(()=>authorize(login(owners[0]),runtime))
  assert.equal(productionfinance.__endpoint.serviceAccountEmail,
    'twh-production-finance@thewayhome-f20bd.iam.gserviceaccount.com')
})

test('Production is disabled by default even in a valid hosted runtime',()=>{
  for (const value of [undefined,'','1','TRUE','false',true]) {
    assert.throws(()=>check({TWH_PRODUCTION_FINANCE_ENABLED:value}),/Production finance disabled/)
  }
})

test('Production callable rejects all emulator operations before database access',async()=>{
  for (const type of ['request','inspect','payment','vat','retryEmail','resendEmail']) {
    await assert.rejects(productionfinance.run({auth:login(owners[0]),data:{type,
      TWH_PRODUCTION_FINANCE_ENABLED:'true'}}),{code:'failed-precondition'})
  }
})

test('Production requires matching app, Firestore project and explicit default database',()=>{
  const app = {options:{projectId}}
  const db = {projectId,databaseId:'(default)'}
  assert.equal(productionDatabase(app,db),db)
  assert.throws(()=>productionDatabase({options:{projectId:'demo-thewayhome'}},db))
  assert.throws(()=>productionDatabase(app,{...db,projectId:'demo-thewayhome'}))
  for (const databaseId of ['owner-review','',undefined]) {
    assert.throws(()=>productionDatabase(app,{...db,databaseId}))
  }
})

test('Both production administrators require matching password identity and token claims',()=>{
  const data = {type:'inspect'}
  for (const uid of owners) {
    const auth = login(uid)
    productionAccess(auth,data)
    for (const key of ['sub','aud','iss','firebase']) {
      assert.throws(()=>productionAccess({...auth,token:{...auth.token,[key]:'wrong'}},data),
        {code:'permission-denied'})
    }
  }
  assert.throws(()=>productionAccess(login('other'),data),{code:'permission-denied'})
  assert.throws(()=>productionAccess(null,data),{code:'unauthenticated'})
})

test('Only request submission permits anonymous access and no client selects production routing',()=>{
  productionAccess(null,{type:'request'})
  for (const type of ['payment','vat','readVat','invoices','retryEmail','unknown']) {
    assert.throws(()=>productionAccess(null,{type}),{code:'unauthenticated'})
  }
  for (const key of ['project','projectId','database','databaseId','environment','serviceAccount',
    'TWH_PRODUCTION_FINANCE_ENABLED']) {
    assert.throws(()=>productionAccess(login(owners[0]),{type:'request',[key]:'override'}))
  }
})
