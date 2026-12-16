import {spawnSync} from 'node:child_process'
import {readdirSync} from 'node:fs'
import process from 'node:process'

if (process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8081'
  || process.env.GCLOUD_PROJECT !== 'demo-thewayhome') {
  throw new Error('Use npm test to start the isolated demo emulators')
}
// Existing suites clear the same demo database, so run files sequentially.
const files = readdirSync('tests').filter(f => /\.test\.[cm]js$/.test(f))
const run = spawnSync(process.execPath, ['--test', '--test-concurrency=1', ...files.map(f => 'tests/' + f)], {
  stdio: 'inherit', env: {...process.env, THEWAYHOME_TEST: '1'}
})
process.exitCode = run.status ?? 1
