import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {ownerreview,reviewProject} from '../functions/index.js'

test('Review runtime rejects mixed production and emulator environments',()=>{
  const hosted={GCLOUD_PROJECT:'thewayhome-f20bd',K_SERVICE:'ownerreview'}
  const local={FUNCTIONS_EMULATOR:'true',GCLOUD_PROJECT:'demo-thewayhome',
    FIRESTORE_EMULATOR_HOST:'127.0.0.1:18082',FIREBASE_AUTH_EMULATOR_HOST:'127.0.0.1:19098'}
  assert.equal(reviewProject(hosted),hosted.GCLOUD_PROJECT)
  assert.equal(reviewProject(local),local.GCLOUD_PROJECT)
  for(const runtime of [hosted,local])for(const field of Object.keys(runtime))
    assert.throws(()=>reviewProject({...runtime,[field]:''}))
  for(const key of ['FIRESTORE_EMULATOR_HOST','FIREBASE_AUTH_EMULATOR_HOST','FUNCTIONS_EMULATOR'])
    assert.throws(()=>reviewProject({...hosted,[key]:local[key]}))
  assert.throws(()=>reviewProject({...local,GCLOUD_PROJECT:hosted.GCLOUD_PROJECT}))
})

test('Review deployment has only a named database, separate site and restricted runtime',()=>{
  const config=JSON.parse(readFileSync('firebase.review.json','utf8'))
  assert.deepEqual(config.firestore.map(c=>c.database),['owner-review'])
  assert.equal(config.firestore[0].rules,'firestore.review.rules')
  assert.equal(config.hosting.site,'thewayhome-f20bd-review')
  assert.equal(config.hosting.public,'dist-owner-review')
  assert.equal(config.hosting.headers[0].headers[0].value,'noindex, nofollow')
  assert.equal(config.functions.runtime,'nodejs22')
  const endpoint=ownerreview.__endpoint
  assert.equal(endpoint.serviceAccountEmail,'twh-owner-review@thewayhome-f20bd.iam.gserviceaccount.com')
  assert.equal(endpoint.minInstances,0)
  assert.equal(endpoint.maxInstances,2)
  assert.deepEqual(endpoint.region,['africa-south1'])
})
